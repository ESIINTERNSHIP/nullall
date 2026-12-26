/* NullAll configuration */
var BACKEND_URL = 'https://script.google.com/macros/s/AKfycbwoooDpI7S_uGYgOYtEwdTOeB35N5Llbvon9ihUtXEXwzK0dt3KxvuFF0rbnOskS434fQ/exec';
var GOOGLE_CLIENT_ID = '773946263709-ai6me04ucgnt443982cu838tk6vmn2t2.apps.googleusercontent.com';

/* ============================================================
   NullAll frontend
   Backend contract (Apps Script Web App):
     POST text/plain JSON {action, token, ...payload}
     Response: {ok:true, ...} or {ok:false, error:"..."}
   Actions: signup, verifyEmail, resendOtp, login, logout, me,
     updateProfile, listTools, getTool, getProfile, searchProfiles,
     createTool, like, review, follow,
     report, download, share, recoverRequest, recoverReset,
     setProfileImage, removeProfileImage, startUpload,
     adminList, adminApprove, adminRemove, adminSetVip,
     editTool, deleteOwnTool, platformStats, adminBroadcast,
     adminSuspend, adminUnsuspend, adminLogs, adminStats
   Stay signed in (GitHub jaisa): session token localStorage mein
   save hota hai (Remember me band ho to sirf sessionStorage mein),
   refresh / browser dobara kholne par backend se verify karke user
   restore hota hai. Password kabhi save nahi hota, sirf token.
   Ek account sirf ek device: nayi device sign-in par backend
   purani device ka session khatam kar deta hai.
   ============================================================ */
(function(){
'use strict';

var BACKEND_CONNECTED = !!BACKEND_URL && BACKEND_URL.indexOf('PASTE_YOUR') !== 0;
var OTP_RE = /^[A-Za-z0-9]{20}$/; /* 20 characters, mixed letters + numbers */
var DRIVE_READY = GOOGLE_CLIENT_ID && GOOGLE_CLIENT_ID.indexOf('PASTE_YOUR') !== 0;
var CATEGORIES = ['Red Team','Blue Team','OSINT','CTF','Automation'];
var RESERVED = ['owner','nullall','admin','administrator','moderator','mod','support',
  'official','staff','system','root','null','help','team','security','api','www',
  'sleepingdays','proto','constructor','prototype'];
var OWNER_USERNAME = 'sleeping@days';
/* Squash look-alike spellings so OWNER, 0wner, own3r, o.w.n.e.r,
   owner123, theowner, owner_official all count as "owner". */
function squashName(value){
  var leet = {'0':'o','1':'i','3':'e','4':'a','5':'s','7':'t','@':'a','$':'s','!':'i',
    '\u043e':'o','\u0435':'e','\u0430':'a','\u0440':'p','\u0441':'c','\u0445':'x'};
  var out = '';
  String(value || '').toLowerCase().split('').forEach(function(ch){
    ch = leet[ch] || ch;
    if (/[a-z0-9]/.test(ch)) out += ch;
  });
  return out.replace(/(.)\1+/g, '$1');
}
function isReservedName(value){
  if (String(value || '').trim().toLowerCase() === OWNER_USERNAME) return true;
  var squashed = squashName(String(value || '').replace(/@/g, ''));
  if (!squashed) return false;
  if (squashed.indexOf('owner') !== -1) return true;
  /* VIP word reserved, but real names like vipul/vipin are allowed:
     block vip, vvip, v1p, v.i.p, vip123, thevip and vip as a separate
     word (vip_official), not vip as the start of a longer name. */
  if (squashed === 'vip' || /^vip[0-9]/.test(squashed) || /vip$/.test(squashed)) return true;
  var alpha = squashName(String(value || '').replace(/[^a-zA-Z]/g, ''));
  if (alpha === 'vip' || /vip$/.test(alpha)) return true;
  var tokens = String(value || '').toLowerCase().split(/[^a-z0-9@]+/);
  for (var i = 0; i < tokens.length; i++) {
    if (squashName(tokens[i].replace(/@/g, '')) === 'vip') return true;
  }
  if (squashed.indexOf(squashName('sleepingdays')) !== -1) return true;
  /* Compare in squashed form too, so null/support/official/security/
     nullall (double letters) cannot slip through. */
  return RESERVED.map(squashName).indexOf(squashed) !== -1;
}
var MAX_FILE = 1024 * 1024 * 1024; /* 1 GB */
var USERNAME_RE = /^[A-Za-z0-9._-]{3,30}$/;
/* The pre-made Owner username sleeping@days contains @ and is the
   only exception; nobody can register it (reserved check below). */
function validUsernameFormat(un){ return un === OWNER_USERNAME || USERNAME_RE.test(un); }

function readSavedToken(){
  try {
    var t = localStorage.getItem('nullall_token') || '';
    if (t) return t;
    /* Remember-off wala token sessionStorage mein hi rehta hai.
       Usay localStorage mein migrate karna remember-off ko chupke
       se permanent bana deta tha — wo bug hata diya. Session
       token sirf is tab/session ke liye hai. */
    return sessionStorage.getItem('nullall_token') || '';
  } catch(e){ return ''; }
}
function savedTokenIsRemembered(){
  try { return !!localStorage.getItem('nullall_token'); } catch(e){ return true; }
}
/* Mazboot random (OAuth nonce / viewKey): Math.random nahi. */
function randomHex(bytes){
  var out = '';
  try {
    var buf = new Uint8Array(bytes || 16);
    crypto.getRandomValues(buf);
    for (var i = 0; i < buf.length; i++)
      out += ('0' + buf[i].toString(16)).slice(-2);
    return out;
  } catch(e) {
    /* getRandomValues na mile to bhi guessable sequence na bane */
    for (var j = 0; j < (bytes || 16) * 2; j++)
      out += '0123456789abcdef'.charAt(Math.floor(Math.random() * 16));
    return out + Date.now().toString(16);
  }
}
/* Selector injection se bachao: dynamic value hamesha escape. */
function escSel(value){
  value = String(value == null ? '' : value);
  if (window.CSS && CSS.escape) return CSS.escape(value);
  return value.replace(/["\\\]]/g, '\\$&');
}
function saveToken(token, remember){
  try {
    if (!token) {
      localStorage.removeItem('nullall_token');
      sessionStorage.removeItem('nullall_token');
    } else if (remember === false) {
      localStorage.removeItem('nullall_token');
      sessionStorage.setItem('nullall_token', token);
    } else {
      sessionStorage.removeItem('nullall_token');
      localStorage.setItem('nullall_token', token);
    }
  } catch(e){}
}
var state = {
  user: null, token: readSavedToken(), remember: savedTokenIsRemembered(),
  tools: [], query: '',
  detail: null, reviews: [], profile: null,
  liked: Object.create(null), followed: Object.create(null),
  starred: Object.create(null), watching: Object.create(null), rating: 0,
  releases: [], issues: [], contributors: [], activity: [],
  pinnedTools: [], pinnedIds: [], manualPins: false, profileTools: [],
  starredTools: [], activityDays: {},
  profileActivity: [], noticeUnread: 0,
  reportToolId: null, recoverUsername: '', searchTab: 'tools', homepage: null,
  sort: 'top', related: [], platformStats: null,
  verifyUsername: '', people: [],
  driveToken: '', driveTokenExpiresAt: 0, drivePromise: null, driveConnecting: false,
  driveEverConnected: false, driveLastError: '', folderPromise: null, totalTools: null,
  myTools: null, myToolsFor: '',
  viewKey: (function(){ try{ var k=sessionStorage.getItem('nullall_viewkey'); if(!k){ k=randomHex(16); sessionStorage.setItem('nullall_viewkey',k);} return k; }catch(e){ return 'guest'; } })()
};

/* ---------------- helpers ---------------- */
function $(id){ return document.getElementById(id); }
function esc(s){
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){
    return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
  });
}
function num(v){ var n = Number(v); return isFinite(n) ? n : 0; }
/* Animated stat number: app.js FX engine 0 se target tak ginta hai. */
function cnum(v){
  var n = num(v);
  return '<span class="cnum" data-v="' + n + '">' + n + '</span>';
}
function fmtSize(bytes){
  bytes = Number(bytes) || 0;
  if (!bytes) return '0 B';
  var u = ['B','KB','MB','GB'], i = 0;
  while (bytes >= 1024 && i < u.length - 1){ bytes /= 1024; i++; }
  return (i === 0 ? bytes : bytes.toFixed(bytes >= 100 ? 0 : 1)) + ' ' + u[i];
}
function fmtDate(iso){
  if (!iso) return '';
  var d = new Date(iso);
  if (isNaN(d)) return '';
  return d.toLocaleDateString(undefined, {day:'numeric', month:'short', year:'numeric'});
}
function stars(avg){
  var full = Math.round(Number(avg) || 0), out = '';
  for (var i = 1; i <= 5; i++) out += icon('star', i <= full);
  return out;
}
var toastTimer = null;
function toast(msg){
  var t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function(){ t.classList.add('hidden'); }, 4200);
}
/* Professional GitHub Octicons-style SVG icons (16px, currentColor). */
var ICON_PATHS = {
  star:'<path d="M8 1.6l1.95 4.05 4.45.6-3.25 3.1.8 4.45L8 11.65l-3.95 2.15.8-4.45L1.6 6.25l4.45-.6z"/>',
  eye:'<path d="M1.2 8S3.7 3.8 8 3.8 14.8 8 14.8 8 12.3 12.2 8 12.2 1.2 8 1.2 8z"/><circle cx="8" cy="8" r="2.4"/>',
  heart:'<path d="M8 13.8S2.7 10.6 2.7 6.9A2.9 2.9 0 0 1 8 5.1a2.9 2.9 0 0 1 5.3 1.8c0 3.7-5.3 6.9-5.3 6.9z"/>',
  download:'<path d="M8 2v7.6M4.8 6.8L8 10l3.2-3.2M2.6 13.4h10.8"/>',
  share:'<circle cx="4" cy="8" r="2"/><circle cx="12" cy="3.6" r="2"/><circle cx="12" cy="12.4" r="2"/><path d="M5.8 7l4.4-2.4M5.8 9l4.4 2.4"/>',
  flag:'<path d="M3.6 14V2.4M3.6 3h7.8l-2 2.8 2 2.8H3.6"/>',
  bell:'<path d="M4.2 11.4V7.2a3.8 3.8 0 0 1 7.6 0v4.2l1.4 1.9H2.8z"/><path d="M6.6 13.6a1.7 1.7 0 0 0 2.8 0"/>',
  plus:'<path d="M8 3v10M3 8h10"/>',
  search:'<circle cx="7" cy="7" r="4.4"/><path d="M10.4 10.4L14 14"/>',
  moon:'<path d="M13.4 9.8A6 6 0 1 1 6.2 2.6a4.9 4.9 0 0 0 7.2 7.2z"/>',
  sun:'<circle cx="8" cy="8" r="3.2"/><path d="M8 1.6v1.8M8 12.6v1.8M1.6 8h1.8M12.6 8h1.8M3.5 3.5l1.3 1.3M11.2 11.2l1.3 1.3M12.5 3.5l-1.3 1.3M4.8 11.2l-1.3 1.3"/>',
  gear:'<circle cx="8" cy="8" r="2.3"/><path d="M8 1.7v2.1M8 12.2v2.1M1.7 8h2.1M12.2 8h2.1M3.6 3.6l1.5 1.5M10.9 10.9l1.5 1.5M12.4 3.6l-1.5 1.5M5.1 10.9l-1.5 1.5"/>',
  person:'<circle cx="8" cy="5.4" r="3"/><path d="M2.6 13.8c.8-2.4 2.8-3.7 5.4-3.7s4.6 1.3 5.4 3.7"/>',
  people:'<circle cx="6" cy="5.6" r="2.7"/><path d="M1.4 13.4c.7-2.2 2.4-3.4 4.6-3.4s3.9 1.2 4.6 3.4M10.6 3.2a2.7 2.7 0 0 1 0 4.9M12.2 10.2c1.2.5 2 1.5 2.4 3.2"/>',
  repo:'<path d="M3.4 2.4h9.2v11.2H5a1.6 1.6 0 0 1-1.6-1.6z"/><path d="M3.4 12h9.2"/>',
  code:'<path d="M5.4 4.6L2.2 8l3.2 3.4M10.6 4.6L13.8 8l-3.2 3.4"/>',
  issue:'<circle cx="8" cy="8" r="6"/><path d="M8 5v3.6"/><circle cx="8" cy="11.2" r=".4" fill="currentColor"/>',
  tag:'<path d="M2.6 2.6h5.6l5.2 5.2-5.6 5.6-5.2-5.2z"/><circle cx="5.6" cy="5.6" r="1.1"/>',
  clock:'<circle cx="8" cy="8" r="6"/><path d="M8 4.8V8l2.2 1.4"/>',
  drive:'<path d="M5.2 12.8h6.1a3 3 0 0 0 .6-5.9A4.4 4.4 0 0 0 3.4 8a2.9 2.9 0 0 0 1.8 4.8z"/>',
  lock:'<rect x="3.4" y="7" width="9.2" height="6.6" rx="1.4"/><path d="M5.4 7V5.2a2.6 2.6 0 0 1 5.2 0V7"/><circle cx="8" cy="10.3" r="1"/>',
  mail:'<rect x="2" y="3.6" width="12" height="8.8" rx="1.4"/><path d="M2.6 4.6L8 8.6l5.4-4"/>',
  check:'<path d="M2.8 8.6l3.4 3.4L13.2 4.6"/>',
  x:'<path d="M4 4l8 8M12 4l-8 8"/>',
  chevD:'<path d="M4 6l4 4 4-4"/>',
  chevR:'<path d="M6 4l4 4-4 4"/>',
  alert:'<path d="M8 2.2L14.4 13H1.6z"/><path d="M8 6.4v3.2"/><circle cx="8" cy="11.4" r=".4" fill="currentColor"/>',
  shield:'<path d="M8 1.8l5 1.8v4c0 3.2-2.1 5.4-5 6.6-2.9-1.2-5-3.4-5-6.6v-4z"/><path d="M5.8 8l1.6 1.6 2.8-3"/>',
  appearance:'<circle cx="8" cy="8" r="6"/><path d="M8 2v12a6 6 0 0 1 0-12z" fill="currentColor" stroke="none"/>',
  signout:'<path d="M6.5 3H3.4v10h3.1M10 5l3 3-3 3M13 8H6"/>',
  image:'<rect x="2.2" y="3" width="11.6" height="10" rx="1.6"/><circle cx="5.6" cy="6.4" r="1.3"/><path d="M3 12.4l3.6-3.6 2.4 2.4 2-2 2 2"/>',
  upload:'<path d="M8 10.5V2.8M4.8 5.8L8 2.6l3.2 3.2M2.6 13.4h10.8"/>',
  key:'<circle cx="5.4" cy="10.6" r="3.2"/><path d="M7.8 8.2L13.4 2.6M11 5l2.2 2.2M8.8 7.2l1.8 1.8"/>',
  pin:'<path d="M9.6 1.8l4.6 4.6-2 .6-2.4 2.4.2 3.4-1.6 1.6-1.9-3.9-3.9 3.9-1.2-1.2 3.9-3.9-3.9-1.9 1.6-1.6 3.4.2 2.4-2.4z"/>',
  grip:'<circle cx="5.5" cy="3.5" r=".9" fill="currentColor"/><circle cx="10.5" cy="3.5" r=".9" fill="currentColor"/><circle cx="5.5" cy="8" r=".9" fill="currentColor"/><circle cx="10.5" cy="8" r=".9" fill="currentColor"/><circle cx="5.5" cy="12.5" r=".9" fill="currentColor"/><circle cx="10.5" cy="12.5" r=".9" fill="currentColor"/>',
  pencil:'<path d="M11.3 2.3l2.4 2.4-8.2 8.2-3 .8.8-3z"/><path d="M9.9 3.7l2.4 2.4"/>',
  globe:'<circle cx="8" cy="8" r="6.2"/><path d="M1.8 8h12.4M8 1.8c1.7 1.7 2.6 3.8 2.6 6.2S9.7 12.5 8 14.2C6.3 12.5 5.4 10.4 5.4 8S6.3 3.5 8 1.8z"/>',
  book:'<path d="M8 3.4C6.6 2.4 4.6 2 2.6 2.2v10.6c2-.2 4 .2 5.4 1.2 1.4-1 3.4-1.4 5.4-1.2V2.2c-2-.2-4 .2-5.4 1.2z"/><path d="M8 3.4V14"/>'
};
function icon(name, filled){
  return '<svg class="octicon' + (filled ? ' filled' : '') + '" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">' +
    (ICON_PATHS[name] || '') + '</svg>';
}
/* Joining-style logo generated from the profile name; the name is written in it. */
function joinLogo(profileName, cls){
  var name = String(profileName || 'NullAll').trim() || 'NullAll';
  var words = name.split(/\s+/).filter(Boolean);
  var initials = words.length > 1
    ? words.slice(0,3).map(function(w){ return w.charAt(0); }).join('')
    : name.replace(/[^A-Za-z0-9]/g,'').slice(0,2) || name.slice(0,2);
  initials = initials.toUpperCase();
  var letters = initials.split('').map(function(ch, i){
    return i === 1 ? '<i>' + esc(ch) + '</i>' : esc(ch);
  }).join('');
  return '<span class="join-logo ' + (cls || '') + '" aria-label="' + esc(name) + ' logo">' +
    '<span class="initials">' + letters + '</span>' +
    '<span class="pname">' + esc(name) + '</span></span>';
}
/* Thumbnail size jagah ke hisaab se: list mein chhoti (fast),
   profile page par bari. URL fileId par stable hai — browser cache
   dobara download nahi karta; nayi image = naya fileId = naya URL. */
function safeProfileImageUrl(url, size){
  try {
    var u = new URL(String(url || ''));
    if (u.protocol !== 'https:' || u.hostname !== 'drive.google.com') return '';
    var id = u.searchParams.get('id') || '';
    if (!/^[A-Za-z0-9_-]{10,200}$/.test(id)) return '';
    if (u.pathname === '/uc' && u.searchParams.get('export') === 'view')
      return 'https://drive.google.com/uc?export=view&id=' + encodeURIComponent(id);
    if (u.pathname !== '/thumbnail') return '';
    var sz = [64, 96, 128, 256, 512].indexOf(size) !== -1 ? size : 128;
    return 'https://drive.google.com/thumbnail?id=' + encodeURIComponent(id) + '&sz=w' + sz;
  } catch(e){ return ''; }
}
/* Uploaded image (har member, GIF animated bhi) warna joining logo.
   Performance: fixed width/height (layout jump nahi), lazy load,
   async decode, peeche initials placeholder — image load fail ho
   to initials hi dikhte rehte hain, page hang nahi hota. */
var AVATAR_SIZES = {sm:{px:20, thumb:64}, md:{px:40, thumb:96}, lg:{px:296, thumb:512}};
function profileAvatar(person, cls){
  cls = cls || 'md';
  var spec = AVATAR_SIZES[cls] || {px:64, thumb:128};
  var url = person ? safeProfileImageUrl(person.profileImageUrl, spec.thumb) : '';
  if (url && person) {
    return '<span class="avatar-wrap ' + cls + '">' +
      joinLogo(person.profileName, cls) +
      '<img class="profile-image ' + cls + '" src="' + esc(url) +
      '" alt="' + esc(person.profileName || 'Profile') + ' profile image"' +
      ' width="' + spec.px + '" height="' + spec.px + '"' +
      (cls === 'lg' ? ' fetchpriority="high"' : ' loading="lazy"') +
      ' decoding="async" referrerpolicy="no-referrer"></span>';
  }
  return joinLogo(person ? person.profileName : 'NullAll', cls);
}
function initAvatarFallback(){
  /* Image fail ho to chhupa do — peeche initials placeholder hai. */
  document.addEventListener('error', function(e){
    var t = e.target;
    if (t && t.tagName === 'IMG' && t.classList.contains('profile-image'))
      t.classList.add('img-failed');
  }, true);
}
function ownerBadge(userOrTool){
  return (userOrTool && userOrTool.isOwner)
    ? ' <span class="badge badge-owner">' + icon('shield') + 'OWNER</span>' : '';
}
function vipBadge(userOrTool){
  return (userOrTool && userOrTool.isVip && !userOrTool.isOwner)
    ? ' <span class="badge badge-vip">' + icon('star', true) + 'VIP</span>' : '';
}
function memberBadge(userOrTool){
  return ownerBadge(userOrTool) + vipBadge(userOrTool);
}
function toolBadges(t){
  var out = '<span class="badge badge-cat">' + esc(t.category) + '</span>';
  if (t.visibility === 'followers') out += '<span class="badge badge-private">Followers Only</span>';
  if (t.ownerBadge) out += '<span class="badge badge-approved">' + icon('check') + 'Owner Approved</span>';
  if (t.dangerousFile) out += '<span class="badge badge-pending">' + icon('alert') + 'Executable file — scan before running</span>';
  if (t.status && t.status !== 'approved')
    out += '<span class="badge badge-pending">Pending Owner review</span>';
  return out;
}

function topicChips(topics){
  var list = String(topics || '').split(',').filter(Boolean);
  if (!list.length) return '';
  return '<div class="topic-row">' + list.map(function(t){
    return '<span class="topic-chip">' + esc(t) + '</span>';
  }).join('') + '</div>';
}
/* Safe README rendering (GitHub markdown jaisa, lekin safe):
   text pehle escape hota hai, phir markdown marks lagte hain —
   headings, lists, quote, hr, code block, table, bold/italic,
   inline code aur sirf https links. Script/HTML kabhi nahi chalta.
   Sheet formula guard ka leading apostrophe display par hat jata hai. */
function renderReadme(text){
  var raw = String(text || '');
  if (/^'[=+\-@]/.test(raw)) raw = raw.slice(1);
  var lines = esc(raw).split(/\r?\n/), out = [], i = 0;
  function inline(x){
    return x
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>')
      .replace(/\[([^\]]+)\]\((https:\/\/[^\s)&]+(?:&amp;[^\s)]*)?)\)/g,
        '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  }
  function cells(row){
    return row.replace(/^\||\|$/g, '').split('|').map(function(c){ return c.trim(); });
  }
  while (i < lines.length) {
    var line = lines[i];
    if (/^```/.test(line.trim())) {
      var buf = []; i++;
      while (i < lines.length && !/^```/.test(lines[i].trim())) buf.push(lines[i++]);
      i++;
      out.push('<pre class="md-code"><code>' + buf.join('\n') + '</code></pre>');
      continue;
    }
    var h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      var lvl = Math.min(h[1].length + 1, 6);
      out.push('<h' + lvl + '>' + inline(h[2]) + '</h' + lvl + '>'); i++; continue;
    }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { out.push('<hr>'); i++; continue; }
    if (/^\s*&gt;\s?/.test(line)) {
      var q = [];
      while (i < lines.length && /^\s*&gt;\s?/.test(lines[i]))
        q.push(inline(lines[i++].replace(/^\s*&gt;\s?/, '')));
      out.push('<blockquote>' + q.join('<br>') + '</blockquote>'); continue;
    }
    if (/^\s*[-*]\s+/.test(line) || /^\s*\d+[.)]\s+/.test(line)) {
      var ordered = /^\s*\d+[.)]\s+/.test(line), items = [];
      while (i < lines.length &&
             (ordered ? /^\s*\d+[.)]\s+/ : /^\s*[-*]\s+/).test(lines[i])) {
        var item = lines[i++].replace(/^\s*(?:[-*]|\d+[.)])\s+/, '');
        item = item.replace(/^\[( |x|X)\]\s+/, function(m, c){
          return '<input type="checkbox" disabled' +
            (c.toLowerCase() === 'x' ? ' checked' : '') + '> ';
        });
        items.push('<li>' + inline(item) + '</li>');
      }
      out.push((ordered ? '<ol>' : '<ul>') + items.join('') +
               (ordered ? '</ol>' : '</ul>'));
      continue;
    }
    if (line.indexOf('|') !== -1 && i + 1 < lines.length &&
        /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1]) &&
        lines[i + 1].indexOf('-') !== -1) {
      var head = cells(line); i += 2; var rows = [];
      while (i < lines.length && lines[i].indexOf('|') !== -1 && lines[i].trim()) {
        rows.push(cells(lines[i++])); 
      }
      out.push('<div class="md-table-wrap"><table class="md-table"><thead><tr>' +
        head.map(function(c){ return '<th>' + inline(c) + '</th>'; }).join('') +
        '</tr></thead><tbody>' + rows.map(function(r){
          return '<tr>' + r.map(function(c){ return '<td>' + inline(c) + '</td>'; }).join('') + '</tr>';
        }).join('') + '</tbody></table></div>');
      continue;
    }
    if (line.trim()) out.push('<p>' + inline(line) + '</p>');
    i++;
  }
  return out.join('');
}


/* ---------------- loading helpers: hang kabhi nahi ----------------
   Har backend call par top progress bar + Loading pill, har
   button par spinner + disabled + "Loading...", double-click
   guard, timeout par saaf error. Success ho ya fail, loading
   hamesha band hoti hai. */
var pendingApi = 0;
function syncGlobalLoading(){
  var bar = $('topProgress'), pill = $('loadingPill');
  var on = pendingApi > 0;
  if (bar) { bar.classList.toggle('on', on); bar.setAttribute('aria-hidden', on ? 'false' : 'true'); }
  if (pill) pill.classList.toggle('hidden', !on);
  document.body.setAttribute('aria-busy', on ? 'true' : 'false');
}
function apiStarted(){ pendingApi++; syncGlobalLoading(); }
function apiFinished(){ pendingApi = Math.max(0, pendingApi - 1); syncGlobalLoading(); }
function spinnerHtml(label){
  return '<span class="btn-spinner" aria-hidden="true"></span>' + esc(label || 'Loading...');
}
function setBtnLoading(btn, on, label){
  if (!btn) return false;
  if (on) {
    if (btn.getAttribute('data-loading') === '1') return false; /* double-click guard */
    btn.setAttribute('data-loading', '1');
    if (!btn.hasAttribute('data-orig-html')) btn.setAttribute('data-orig-html', btn.innerHTML);
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    btn.classList.add('is-loading');
    btn.innerHTML = spinnerHtml(label || 'Loading...');
    return true;
  }
  btn.removeAttribute('data-loading');
  btn.disabled = false;
  btn.removeAttribute('aria-busy');
  btn.classList.remove('is-loading');
  if (btn.hasAttribute('data-orig-html')) {
    /* Agar beech mein naya label lag gaya (Starred/Liked) to wahi rakho */
    if (btn.innerHTML.indexOf('btn-spinner') !== -1)
      btn.innerHTML = btn.getAttribute('data-orig-html');
    btn.removeAttribute('data-orig-html');
  }
  return true;
}
/* Buttons ka group (maslan saaray Star buttons ek tool ke) */
function setGroupLoading(selector, on, label){
  var list = document.querySelectorAll(selector), first = true;
  Array.prototype.forEach.call(list, function(b){
    if (on && first) { setBtnLoading(b, true, label); first = false; }
    else if (on) { b.disabled = true; b.setAttribute('aria-busy','true'); b.classList.add('is-loading'); b.setAttribute('data-group-loading','1'); }
    else if (b.getAttribute('data-group-loading') === '1') {
      b.removeAttribute('data-group-loading'); b.disabled = false;
      b.removeAttribute('aria-busy'); b.classList.remove('is-loading');
    } else setBtnLoading(b, false);
  });
}
var busyKeys = Object.create(null);
/* Ek action ek waqt mein ek hi baar: fn() promise return kare. */
function runBusy(key, btn, label, fn){
  /* Double-click: doosri call nahi chalegi, wahi pehli wali
     promise milegi taake .then handlers crash na hon. */
  if (key && busyKeys[key]) return busyKeys[key];
  if (btn && btn.getAttribute && btn.getAttribute('data-loading') === '1')
    return Promise.resolve(null);
  setBtnLoading(btn, true, label);
  var result;
  try { result = fn(); } catch(e) { result = Promise.reject(e); }
  var tracked = Promise.resolve(result).then(function(v){
    if (key) delete busyKeys[key];
    setBtnLoading(btn, false);
    return v;
  }, function(err){
    if (key) delete busyKeys[key];
    setBtnLoading(btn, false);
    throw err;
  });
  if (key) busyKeys[key] = tracked;
  return tracked;
}
function errorBox(title, err, retryAttr){
  return '<div class="empty retry-box"><h3>' + esc(title) + '</h3><p>' +
    esc((err && err.message) || 'Something went wrong.') + '</p>' +
    (retryAttr ? '<button class="btn btn-red" type="button" ' + retryAttr + '>Try again</button>' : '') +
    '</div>';
}

/* ---------------- backend API ---------------- */
var API_TIMEOUT_MS = 45000;
function api(action, payload){
  var body = {};
  Object.keys(payload || {}).forEach(function(k){
    if (k !== 'action' && k !== 'token') body[k] = payload[k];
  });
  body.action = action;
  body.token = state.token || '';
  if (!BACKEND_CONNECTED) {
    /* No backend = no data. Never invent tools, users or counts. */
    if (action === 'listTools') return Promise.resolve({ok:true, tools:[]});
    if (action === 'searchProfiles') return Promise.resolve({ok:true, profiles:[]});
    return Promise.reject(new Error('The NullAll backend is not connected yet, so accounts and tools cannot be used right now.'));
  }
  apiStarted();
  var ctl = window.AbortController ? new AbortController() : null;
  var timedOut = false;
  var timer = setTimeout(function(){
    timedOut = true;
    if (ctl) { try { ctl.abort(); } catch(e){} }
  }, API_TIMEOUT_MS);
  var opts = {
    method:'POST',
    headers:{'Content-Type':'text/plain;charset=utf-8'},
    body:JSON.stringify(body)
  };
  if (ctl) opts.signal = ctl.signal;
  return fetch(BACKEND_URL, opts).then(function(r){
    return r.text().then(function(text){
      var res = null;
      try { res = JSON.parse(text); } catch(e){}
      if (!res) throw new Error('Backend se sahi jawab nahi aaya. Try again dabao.');
      if (!res.ok) {
        var apiErr = new Error(res.error || 'The server returned an error.');
        /* Ek account ek device: purani device par koi bhi action ho
           to saaf sign-in page par le jao, hang na ho. */
        if (/doosri device/i.test(apiErr.message) && action !== 'login') {
          setTimeout(function(){
            setSession('', null);
            openAuth('login', apiErr.message);
          }, 0);
        }
        throw apiErr;
      }
      return res;
    });
  }).catch(function(err){
    if (timedOut || (err && err.name === 'AbortError'))
      throw new Error('Backend jawab nahi de raha (timeout). Internet check karke Try again dabao.');
    if (err && /failed to fetch|network/i.test(err.message || ''))
      throw new Error('Internet connection ka masla hai. Connection check karke Try again dabao.');
    throw err;
  }).then(function(v){ clearTimeout(timer); apiFinished(); return v; },
          function(err){ clearTimeout(timer); apiFinished(); throw err; });
}
function setSession(token, user, remember){
  state.token = token || ''; state.user = user || null;
  if (remember !== undefined) state.remember = remember !== false;
  saveToken(state.token, state.remember);
  renderHeader();
}
function isAuthError(err){
  return /session khatam|doosri device|pehle login|dobara (login|sign-in)/i
    .test((err && err.message) || '');
}

/* ---------------- header / navigation ---------------- */
function syncVipUploadOption(){
  var vip = $('upVisibilityVip'), hint = $('visibilityHint');
  var canPrivate = !!(state.user && (state.user.isVip || state.user.isOwner));
  if (vip) {
    vip.disabled = !canPrivate;
    if (!canPrivate && vip.checked) {
      var pub = document.querySelector('input[name="upVisibility"][value="public"]');
      if (pub) pub.checked = true;
    }
    var card = $('upVisibilityVipCard');
    if (card) card.classList.toggle('vis-disabled', !canPrivate);
  }
  if (hint) hint.textContent = canPrivate
    ? 'You can make this tool followers-only: your followers can see it, guests and non-followers will not see it at all.'
    : 'Followers-only tools are a VIP feature. Your followers can see the tool; guests and non-followers will not see it at all.';
  var chip = $('upOwnerChip');
  if (chip) chip.textContent = state.user ? state.user.profileName : 'you';
  syncToolNamePath();
}
function syncToolNamePath(){
  var path = $('upTitlePath'), title = $('upTitle');
  if (!path || !title) return;
  var owner = state.user ? state.user.profileName : 'you';
  path.textContent = owner + ' / ' + (title.value.trim() || 'your-tool');
}
function bellSvg(){ return icon('bell'); }
function closeUserMenu(){
  var m = $('userMenu'); if (m) m.classList.add('hidden');
  var b = $('avatarBtn'); if (b) b.setAttribute('aria-expanded','false');
}
function renderDashboard(){
  var side = $('dashSidebar'), layout = $('homeLayout');
  if (!side || !layout) return;
  var head = $('homeHeading'), sub = $('homeSub');
  if (!state.user) {
    side.classList.add('hidden'); side.innerHTML = '';
    layout.classList.remove('has-dash');
    if (head) head.textContent = 'Explore';
    if (sub) sub.textContent = 'Anonymous tools and projects, shared under a profile name. Anyone can read. Only members can download and share.';
    return;
  }
  layout.classList.add('has-dash'); side.classList.remove('hidden');
  if (head) head.textContent = 'Home';
  if (sub) sub.textContent = 'Top 10 tools by stars and views, plus your own tools on the left.';
  var u = state.user;
  var toolsHtml;
  if (state.myTools === null) toolsHtml = '<div class="dash-skeleton" aria-label="Loading your tools"><span class="sk sk-line w90"></span><span class="sk sk-line w60"></span><span class="sk sk-line w40"></span></div>';
  else if (!state.myTools.length) toolsHtml = '<p class="dash-empty">You have not uploaded a tool yet.</p>';
  else toolsHtml = '<ul class="dash-tools">' + state.myTools.slice(0,12).map(function(t){
    return '<li><button type="button" data-open-tool="' + esc(t.id) + '">' + esc(t.title) +
      '<span class="meta">' + icon('star') + ' ' + num(t.stars) + ' · ' + icon('eye') + ' ' + num(t.views) + ' views' +
      (t.status && t.status !== 'approved' ? ' · Pending review' : '') +
      (t.visibility === 'followers' ? ' · Private' : '') + '</span></button></li>';
  }).join('') + '</ul>';
  side.innerHTML =
    '<div class="dash-card"><div class="dash-profile">' + profileAvatar(u,'md') +
    '<div><b>' + esc(u.profileName) + memberBadge(u) + '</b>' +
    '<div class="uname">@' + esc(u.username) + '</div></div></div>' +
    '<div class="dash-stats"><span><b>' + (state.myTools ? state.myTools.length : '—') + '</b> tools</span>' +
    '<span><b>' + num(u.followers) + '</b> followers</span>' +
    (u.isOwner ? '<span><b>OWNER</b></span>' : u.isVip ? '<span><b>VIP</b></span>' : '') + '</div></div>' +
    '<div class="dash-card"><h3>Google Drive</h3>' +
    '<div class="drive-pill"><span class="drive-dot" data-drive-dot></span><span data-drive-status>Google Drive is not connected.</span></div>' +
    '<p class="drive-msg">Your tools are saved in your own Drive (limited drive.file permission only).</p>' +
    '<button class="btn btn-outline btn-sm" type="button" data-connect-drive>Connect Drive</button></div>' +
    '<div class="dash-card"><h3>Your tools</h3>' + toolsHtml +
    '<button class="btn btn-new btn-sm" type="button" data-nav="upload" style="margin-top:12px">' + icon('plus') + 'New tool</button></div>' +
    '<div class="dash-card"><h3>Explore</h3><div class="dash-links">' +
    '<button type="button" data-dash="profile">' + icon('person') + 'Your profile</button>' +
    '<button type="button" data-dash="settings">' + icon('gear') + 'Settings</button>' +
    '<button type="button" data-dash="notices">' + icon('bell') + 'Notices' + (num(state.noticeUnread) ? ' (' + num(state.noticeUnread) + ' new)' : '') + '</button>' +
    (u.isOwner ? '<button type="button" data-nav="admin">' + icon('shield') + 'Owner Panel</button>' : '') +
    '<button type="button" data-nav="how">' + icon('repo') + 'How It Works</button>' +
    '</div></div>';
  syncDriveUi();
}
function loadMyTools(){
  if (!state.user) { state.myTools = null; state.myToolsFor = ''; renderDashboard(); return Promise.resolve(); }
  var who = state.user.username;
  if (state.myToolsFor !== who) { state.myTools = null; state.myToolsFor = who; }
  renderDashboard();
  return api('getProfile', {username: who}).then(function(res){
    if (!state.user || state.user.username !== who) return;
    state.myTools = res.tools || [];
    if (res.profile && typeof res.profile.followers === 'number') state.user.followers = res.profile.followers;
    renderDashboard();
  }).catch(function(err){
    if (state.myTools === null) state.myTools = [];
    renderDashboard();
    toast('Your tools load nahi hue: ' + err.message);
  });
}
function renderHeader(){
  syncVipUploadOption();
  var box = $('headerActions');
  $('navAdmin').classList.toggle('hidden', !(state.user && state.user.isOwner));
  if (state.user) {
    var u = state.user;
    box.innerHTML =
      '<button class="icon-btn" id="newToolBtn" type="button" data-nav="upload" aria-label="Create new tool" title="Create new tool">' + icon('plus') + '</button>' +
      '<button class="icon-btn" id="noticesBtn" type="button" aria-label="Notices">' + bellSvg() +
      (num(state.noticeUnread) ? '<span class="bell-badge">' + num(state.noticeUnread) + '</span>' : '') + '</button>' +
      '<button class="avatar-btn" id="avatarBtn" type="button" aria-haspopup="menu" aria-expanded="false" aria-label="Account menu">' +
      profileAvatar(u,'sm') + icon('chevD') + '</button>' +
      '<div class="user-menu hidden" id="userMenu" role="menu">' +
      '<div class="menu-head"><b>' + esc(u.profileName) + memberBadge(u) + '</b><span>@' + esc(u.username) + '</span></div>' +
      '<div class="menu-drive"><span class="drive-dot" data-drive-dot></span><span data-drive-status>Google Drive is not connected.</span></div>' +
      '<button class="menu-item" type="button" data-menu="profile">' + icon('person') + 'Your profile</button>' +
      '<button class="menu-item" type="button" data-menu="tools">' + icon('repo') + 'Your tools</button>' +
      '<button class="menu-item" type="button" data-menu="upload">' + icon('upload') + 'Upload a tool</button>' +
      '<button class="menu-item" type="button" data-connect-drive>' + icon('drive') + '<span data-connect-label>Connect Drive</span></button>' +
      (u.isOwner ? '<button class="menu-item" type="button" data-menu="admin">' + icon('shield') + 'Owner Panel</button>' : '') +
      '<div class="menu-sep"></div>' +
      '<button class="menu-item" type="button" data-menu="settings">' + icon('gear') + 'Settings</button>' +
      '<button class="menu-item" type="button" data-menu="theme">' + icon('appearance') + 'Appearance: <span data-theme-label>Dark</span></button>' +
      '<button class="menu-item" type="button" data-menu="logout">' + icon('signout') + 'Sign out</button>' +
      '</div>';
    $('noticesBtn').addEventListener('click', openNotices);
    $('avatarBtn').addEventListener('click', function(e){
      e.stopPropagation();
      var m = $('userMenu'), open = m.classList.toggle('hidden') === false;
      $('avatarBtn').setAttribute('aria-expanded', open ? 'true' : 'false');
      syncDriveUi(); syncThemeLabels();
    });
    Array.prototype.forEach.call(box.querySelectorAll('[data-menu]'), function(item){
      item.addEventListener('click', function(){
        var act = item.getAttribute('data-menu');
        closeUserMenu();
        if (act === 'profile') openProfile(u.username, u.profileName, u.isOwner);
        else if (act === 'tools') {
          openProfile(u.username, u.profileName, u.isOwner);
          setTimeout(function(){ var t = $('profileTools'); if (t) t.scrollIntoView({behavior:'smooth'}); }, 600);
        }
        else if (act === 'upload') { showView('upload'); }
        else if (act === 'settings') { openSettings(); }
        else if (act === 'admin') { showView('admin'); loadAdmin(); }
        else if (act === 'theme') applyTheme(currentTheme() === 'dark' ? 'light' : 'dark');
        else if (act === 'logout') doLogout();
      });
    });
    syncDriveUi(); syncThemeLabels();
  } else {
    box.innerHTML =
      '<button class="btn btn-ghost btn-sm" id="headerLogin" type="button">Sign in</button>' +
      '<button class="btn btn-outline btn-sm header-signup" id="headerSignup" type="button">Sign up</button>';
    $('headerLogin').addEventListener('click', function(){ openAuth('login'); });
    $('headerSignup').addEventListener('click', function(){ openAuth('signup'); });
  }
  renderDashboard();
}
function doLogout(){
  if (busyKeys['logout']) return;
  busyKeys['logout'] = true;
  var driveTok = state.driveToken;
  clearDriveToken();
  if (driveTok && window.google && google.accounts && google.accounts.oauth2 &&
      google.accounts.oauth2.revoke) {
    try { google.accounts.oauth2.revoke(driveTok, function(){}); } catch(e){}
  }
  api('logout', {}).catch(function(){}).then(function(){
    delete busyKeys['logout'];
    setSession('', null); state.liked = Object.create(null); state.followed = Object.create(null);
    state.starred = Object.create(null); state.watching = Object.create(null); state.noticeUnread = 0;
    state.myTools = null; state.myToolsFor = '';
    toast('You are logged out. You can still read everything as a guest.');
    showView('home'); loadTools();
  });
}
var VIEW_ACCENTS = {home:'red', detail:'blue', profile:'yellow',
  upload:'blue', how:'yellow', admin:'red', auth:'red', settings:'blue'};
function showView(name){
  ['home','detail','profile','upload','how','admin','auth','settings'].forEach(function(v){
    $('view-' + v).classList.toggle('hidden', v !== name);
  });
  document.documentElement.setAttribute('data-accent', VIEW_ACCENTS[name] || 'red');
  document.body.setAttribute('data-view', name);
  document.body.classList.toggle('auth-mode', name === 'auth');
  if (name !== 'auth') clearAuthHash();
  window.scrollTo(0, 0);
}
function requireLogin(actionLabel){
  if (state.user) return true;
  openAuth('login', 'Log in to ' + actionLabel + '. Guests can read everything, but ' +
    actionLabel + ' needs a NullAll account.');
  return false;
}

/* ---------------- tool list ---------------- */
function toolCard(t, opts){
  opts = (opts && typeof opts === 'object') ? opts : null;
  return '<article class="tool-card' + (t.isVip && !t.isOwner ? ' vip-card' : '') + '">' +
    '<div class="repo-row-main">' +
    '<div class="repo-title">' + profileAvatar(t, 'sm') +
      '<button type="button" class="repo-owner" data-open-profile="' + esc(t.username) +
      '" data-profile-name="' + esc(t.profileName) + '" data-is-owner="' + (t.isOwner ? '1' : '') + '">' +
      esc(t.profileName) + '</button>' + memberBadge(t) +
      '<span class="repo-slash" aria-hidden="true">/</span>' +
      '<h3><button type="button" data-open-tool="' + esc(t.id) + '">' + esc(t.title) + '</button></h3>' +
      '<span class="badge badge-visibility">' + (t.visibility === 'followers' ? 'Followers only' : 'Public') + '</span>' +
      '<span class="badges">' + toolBadges(t) + '</span>' +
    '</div>' +
    '<p class="desc">' + esc(t.description) + '</p>' +
    topicChips(t.topics) +
    '<div class="tool-meta">' +
      (t.language ? '<span><span class="lang-dot" aria-hidden="true"></span>' + esc(t.language) + '</span>' : '') +
      '<span class="meta-ic">' + icon('star') + cnum(t.stars) + '</span>' +
      '<span class="meta-ic">' + icon('eye') + cnum(t.views) + ' views</span>' +
      '<span class="meta-ic">' + icon('download') + cnum(t.downloads) + '</span>' +
      '<span class="meta-ic">' + icon('heart') + cnum(t.likes) + '</span>' +
      '<span class="meta-ic">' + icon('bell') + 'Watching ' + cnum(t.watchers) + '</span>' +
      (t.version ? '<span>v' + esc(t.version) + '</span>' : '') +
      '<span>' + fmtSize(t.fileSize) + '</span>' +
      '<span>Updated ' + fmtDate(t.createdAt) + '</span>' +
    '</div></div>' +
    '<div class="card-actions">' +
      '<button class="btn btn-outline btn-sm" type="button" data-star="' + esc(t.id) + '">' +
        icon('star', state.starred[t.id]) + (state.starred[t.id] ? 'Starred' : 'Star') + '</button>' +
      '<button class="btn btn-outline btn-sm" type="button" data-download="' + esc(t.id) + '">' + icon('download') + 'Download</button>' +
      '<button class="btn btn-outline btn-sm" type="button" data-share="' + esc(t.id) + '">' + icon('share') + 'Share</button>' +
      '<button class="btn btn-outline btn-sm" type="button" data-like="' + esc(t.id) + '">' +
        icon('heart', state.liked[t.id]) + (state.liked[t.id] ? 'Liked' : 'Like') + '</button>' +
      (opts ? '<button class="btn btn-outline btn-sm" type="button" data-pin-tool="' + esc(t.id) + '">' +
        icon('pin') + (opts.pin ? 'Unpin' : 'Pin') + '</button>' : '') +
    '</div></article>';
}
function toolRankScore(t){ return (Number(t.stars) || 0) * 10 + (Number(t.views) || 0); }
function sortByRank(list){
  return list.slice().sort(function(a,b){
    var d = toolRankScore(b) - toolRankScore(a);
    if (d) return d;
    if (num(b.stars) !== num(a.stars)) return num(b.stars) - num(a.stars);
    if (num(b.views) !== num(a.views)) return num(b.views) - num(a.views);
    return String(b.createdAt).localeCompare(String(a.createdAt));
  });
}
function userCard(u){
  return '<button type="button" class="person-card user-card' +
    (u.isVip && !u.isOwner ? ' vip-card' : '') + '" data-open-profile="' + esc(u.username) +
    '" data-profile-name="' + esc(u.profileName) + '" data-is-owner="' + (u.isOwner ? '1' : '') + '">' +
    profileAvatar(u, 'md') + '<span class="user-card-main"><b>' + esc(u.profileName) +
    memberBadge(u) + '</b><span class="user-card-uname">@' + esc(u.username) + '</span>' +
    (u.bio ? '<span class="user-card-bio">' + esc(u.bio) + '</span>' : '') +
    '<span class="user-card-meta">' + icon('repo') + ' ' + num(u.toolsCount) + ' tools · ' +
    icon('people') + ' ' + num(u.followers) + ' followers</span></span></button>';
}
function renderHomeExtra(){
  var box = $('homeExtra'), chips = $('heroChips');
  var hp = state.homepage;
  if (chips) {
    var chipData = hp ? (hp.categories || []).concat(hp.topics || []) : [];
    chips.innerHTML = chipData.slice(0, 10).map(function(c){
      return '<button type="button" class="hero-chip" data-search-chip="' + esc(c.name) + '">' +
        esc(c.name) + ' <span>' + num(c.count) + '</span></button>';
    }).join('');
    Array.prototype.forEach.call(chips.querySelectorAll('[data-search-chip]'), function(b){
      b.addEventListener('click', function(){
        var q = b.getAttribute('data-search-chip');
        $('searchInput').value = q;
        var hero = $('heroSearchInput'); if (hero) hero.value = q;
        state.query = q; state.searchTab = 'tools';
        loadTools();
        var sec = $('toolsSection');
        if (sec) sec.scrollIntoView({behavior:'smooth', block:'start'});
      });
    });
  }
  if (!box) return;
  if (state.query || !hp) { box.innerHTML = ''; return; }
  var html = '';
  if (hp.newest && hp.newest.length) {
    html += '<h2 class="gh-h2 home-sec">New tools</h2><div class="tool-grid">' +
      hp.newest.map(function(t){ return toolCard(t); }).join('') + '</div>';
  }
  if (hp.topUsers && hp.topUsers.length) {
    html += '<h2 class="gh-h2 home-sec">Top users</h2><div class="people-row user-grid">' +
      hp.topUsers.map(userCard).join('') + '</div>';
  }
  box.innerHTML = html;
}
function renderSortChips(){
  var box = $('sortChips'); if (!box) return;
  if (state.query) { box.innerHTML = ''; return; }
  var opts = [['top','Top 10'],['trending','Trending'],['new','Newest'],['downloads','Most downloads']];
  box.innerHTML = '<div class="sort-chips" role="tablist" aria-label="Sort tools">' +
    opts.map(function(o){
      return '<button type="button" role="tab" class="sort-chip' +
        (state.sort === o[0] ? ' active' : '') + '" data-sort="' + o[0] + '">' + o[1] + '</button>';
    }).join('') + '</div>';
  Array.prototype.forEach.call(box.querySelectorAll('[data-sort]'), function(b){
    b.addEventListener('click', function(){
      if (state.sort === b.getAttribute('data-sort')) return;
      state.sort = b.getAttribute('data-sort');
      loadTools();
    });
  });
}
function renderTools(){
  var box = $('toolList');
  renderSortChips();
  $('statTools').textContent = state.totalTools != null ? num(state.totalTools) : state.tools.length;
  var peopleBox = $('peopleResults'), tabsBox = $('searchTabs');
  renderHomeExtra();
  if (state.query) {
    /* GitHub search jaisay tabs: Tools | Users, counts ke saath. */
    if (state.searchTab === 'users' && !state.people.length && state.tools.length)
      state.searchTab = 'tools';
    if (state.searchTab === 'tools' && !state.tools.length && state.people.length)
      state.searchTab = 'users';
    tabsBox.innerHTML = '<div class="search-tabs" role="tablist" aria-label="Search results">' +
      '<button type="button" role="tab" class="search-tab' +
      (state.searchTab === 'tools' ? ' active' : '') + '" data-search-tab="tools">' +
      icon('repo') + 'Tools <span class="count-pill">' + state.tools.length + '</span></button>' +
      '<button type="button" role="tab" class="search-tab' +
      (state.searchTab === 'users' ? ' active' : '') + '" data-search-tab="users">' +
      icon('people') + 'Users <span class="count-pill">' + state.people.length + '</span></button></div>';
    Array.prototype.forEach.call(tabsBox.querySelectorAll('[data-search-tab]'), function(b){
      b.addEventListener('click', function(){
        state.searchTab = b.getAttribute('data-search-tab');
        renderTools();
      });
    });
    if (state.searchTab === 'users') {
      peopleBox.innerHTML = state.people.length
        ? '<div class="people-row user-grid">' + state.people.map(userCard).join('') + '</div>'
        : '<div class="empty"><h3>No users found</h3><p>“' + esc(state.query) +
          '” naam ka koi profile nahi mila. Profile name se search karo.</p></div>';
      box.innerHTML = '';
      return;
    }
    peopleBox.innerHTML = '';
    if (!state.tools.length) {
      box.innerHTML = '<div class="empty"><h3>No tools found</h3>' +
        '<p>“' + esc(state.query) + '” se koi tool match nahi hua. ' +
        (state.people.length ? 'Users tab mein ' + state.people.length + ' profile mile hain.' :
          'Doosra tool naam, topic ya profile name try karo.') + '</p></div>';
      return;
    }
    box.innerHTML = '<div class="tool-grid">' +
      sortByRank(state.tools).map(function(t){ return toolCard(t); }).join('') + '</div>';
    return;
  }
  tabsBox.innerHTML = '';
  peopleBox.innerHTML = '';
  if (!state.tools.length) {
    box.innerHTML = '<div class="empty"><h3>No tools yet</h3>' +
      '<p>No tool has been uploaded to NullAll yet. When members upload tools and the Owner approves them, they will appear here.</p>' +
      '<button class="btn btn-red" type="button" data-nav="upload">Upload the First Tool</button></div>';
    return;
  }
  box.innerHTML = '<div class="tool-grid">' +
    (state.sort === 'top' ? sortByRank(state.tools) : state.tools)
      .slice(0, 10).map(function(t){ return toolCard(t); }).join('') + '</div>';
}
var loadToolsSeq = 0;
function skeletonRows(n){
  var out = '<div class="skeleton-wrap" aria-label="Loading">';
  for (var i = 0; i < (n || 3); i++)
    out += '<div class="skeleton-row"><span class="sk sk-avatar"></span><span class="sk-lines">' +
      '<span class="sk sk-line w60"></span><span class="sk sk-line w90"></span>' +
      '<span class="sk sk-line w40"></span></span></div>';
  return out + '</div>';
}
function setSearchLoading(on){
  var sp = $('searchSpinner'), form = $('searchForm');
  if (sp) sp.classList.toggle('hidden', !on);
  if (form) { form.classList.toggle('is-searching', !!on); form.setAttribute('aria-busy', on ? 'true' : 'false'); }
}
function loadTools(){
  var seq = ++loadToolsSeq;
  setSearchLoading(true);
  $('toolList').setAttribute('aria-busy','true');
  $('toolList').innerHTML = skeletonRows(3);
  $('toolsHeading').textContent = state.query ? 'Search Results'
    : state.sort === 'trending' ? 'Trending Tools'
    : state.sort === 'new' ? 'Newest Tools'
    : state.sort === 'downloads' ? 'Most Downloaded' : 'Top 10 Tools';
  var toolsLabel = $('toolsLabel');
  if (toolsLabel) toolsLabel.textContent = state.query
    ? 'Search — “' + state.query + '”'
    : '01 — ' + (state.sort === 'trending' ? 'Trending now'
      : state.sort === 'new' ? 'Fresh uploads first'
      : state.sort === 'downloads' ? 'Ranked by downloads'
      : 'Top ranked by stars & views');
  document.body.classList.toggle('search-mode', !!state.query);
  /* Ek hi call: search mein Tools+Users, homepage par Top 10 +
     naye tools + top users + categories (fast, hang nahi). */
  var dataP = state.query
    ? api('search', {query:state.query})
    : api('listTools', {query:'', sort:state.sort, perPage:10});
  if (!state.query) {
    api('platformStats', {}).then(function(res){
      state.platformStats = res.stats || null;
      var m = $('statMembers'), d = $('statDownloads');
      if (m && res.stats) m.textContent = num(res.stats.members);
      if (d && res.stats) d.textContent = num(res.stats.downloads);
    }).catch(function(){});
  }
  return dataP
    .then(function(res){
      if (seq !== loadToolsSeq) return; /* stale search reply */
      setSearchLoading(false);
      $('toolList').removeAttribute('aria-busy');
      state.tools = res.tools || [];
      state.totalTools = (typeof res.totalTools === 'number')
        ? res.totalTools : state.totalTools;
      state.people = res.users || res.profiles || [];
      if (!state.query) state.homepage = res.homepage || null;
      state.tools.forEach(function(t){
        if (t.likedByMe) state.liked[t.id] = true;
        if (t.starredByMe) state.starred[t.id] = true;
        if (t.watchingByMe) state.watching[t.id] = true;
        if (t.followingAuthor) state.followed[t.username] = true;
      });
      renderTools();
    })
    .catch(function(err){
      if (seq !== loadToolsSeq) return;
      setSearchLoading(false);
      $('toolList').removeAttribute('aria-busy');
      state.tools = []; state.people = [];
      $('statTools').textContent = '0';
      $('peopleResults').innerHTML = '';
      var st = $('searchTabs'); if (st) st.innerHTML = '';
      $('toolList').innerHTML = errorBox('Could not load tools', err, 'data-retry="tools"');
    });
}
/* ---------------- tool detail ---------------- */
function openTool(toolId, keepScroll){
  var y = keepScroll ? window.scrollY : 0;
  showView('detail');
  if (!keepScroll) $('detailWrap').innerHTML = skeletonRows(2);
  $('detailWrap').setAttribute('aria-busy','true');
  api('getTool', {toolId:toolId, viewKey:state.viewKey}).then(function(res){
    state.detail = res.tool; state.reviews = res.reviews || []; state.rating = 0;
    state.releases = res.releases || []; state.issues = res.issues || [];
    state.contributors = res.contributors || []; state.activity = res.activity || [];
    state.related = res.related || [];
    if (res.tool.likedByMe) state.liked[res.tool.id] = true;
    if (res.tool.starredByMe) state.starred[res.tool.id] = true;
    if (res.tool.watchingByMe) state.watching[res.tool.id] = true;
    $('detailWrap').removeAttribute('aria-busy');
    renderDetail();
    if (keepScroll) window.scrollTo(0, y);
  }).catch(function(err){
    $('detailWrap').removeAttribute('aria-busy');
    $('detailWrap').innerHTML = errorBox('Could not open this tool', err,
      'data-retry-tool="' + esc(toolId) + '"');
  });
}
function renderDetail(){
  var t = state.detail;
  var mine = state.user && state.user.username === t.username;
  var isOwnerUser = state.user && state.user.isOwner;

  /* This section shows Issues only. Reviews are not displayed here. */
  var feed = state.issues.slice()
    .sort(function(a,b){ return new Date(b.createdAt) - new Date(a.createdAt); });

  function issueHtml(i){
    var canManage = isOwnerUser || mine ||
      (state.user && state.user.username === i.username);
    var comments = (i.comments || []).map(function(c){
      return '<div class="review" style="margin-bottom:10px"><div class="r-head">' +
        profileAvatar(c, 'sm') +
        '<div><b>' + esc(c.profileName) + memberBadge(c) + '</b> ' +
        '<span style="color:var(--muted)">@' + esc(c.username) + ' · ' + fmtDate(c.createdAt) + '</span></div></div>' +
        '<p>' + esc(c.text) + '</p></div>';
    }).join('');
    return '<div class="review"><div class="r-head">' + profileAvatar(i, 'sm') +
      '<div><span class="issue-tag' + (i.status === 'closed' ? ' closed' : '') + '">ISSUE' +
      (i.status === 'closed' ? ' · CLOSED' : '') + '</span> <b>' + esc(i.title) + '</b><br>' +
      '<span style="color:var(--muted)">Opened by ' + esc(i.profileName) + memberBadge(i) +
      ' @' + esc(i.username) + ' · ' + fmtDate(i.createdAt) + '</span></div></div>' +
      '<p>' + esc(i.body) + '</p>' +
      '<div class="issue-comments">' + comments +
      '<form data-issue-comment="' + esc(i.id) + '"><div class="field">' +
      '<textarea maxlength="1000" placeholder="Comment on this issue…" aria-label="Comment on this issue"></textarea></div>' +
      '<button class="btn btn-outline btn-sm" type="submit">Comment</button>' +
      (canManage
        ? ' <button class="btn btn-outline btn-sm" type="button" data-issue-status="' + esc(i.id) +
          '" data-status="' + (i.status === 'closed' ? 'open' : 'closed') + '">' +
          (i.status === 'closed' ? 'Reopen Issue' : 'Close Issue') + '</button>'
        : '') +
      '</form></div></div>';
  }
  var feedHtml = feed.length
    ? feed.map(function(i){ return issueHtml(i); }).join('')
    : '<div class="empty"><h3>No issues yet</h3><p>If something is wrong with this tool, open an issue here.</p></div>';

  var releasesHtml = state.releases.length ? state.releases.map(function(r){
    return '<div class="release-row"><span class="ver">v' + esc(r.version) + '</span> ' +
      '<span style="color:var(--muted)">' + fmtDate(r.createdAt) + ' · ' + fmtSize(r.fileSize) +
      ' · ' + num(r.downloads) + ' downloads · by ' + esc(r.profileName) + memberBadge(r) + '</span>' +
      (r.notes ? '<p style="margin:8px 0">' + esc(r.notes) + '</p>' : '') +
      '<button class="btn btn-outline btn-sm" type="button" data-release-download="' + esc(r.id) + '">' + icon('download') + 'Download v' + esc(r.version) + '</button></div>';
  }).join('') : '<div class="empty"><h3>No releases yet</h3><p>Version history will appear here.</p></div>';

  var contribHtml = state.contributors.length
    ? '<div class="contrib-row">' + state.contributors.map(function(c){
        return '<button type="button" class="person-card' + (c.isVip && !c.isOwner ? ' vip-card' : '') + '" data-open-profile="' + esc(c.username) +
          '" data-profile-name="' + esc(c.profileName) + '" data-is-owner="' + (c.isOwner ? '1' : '') + '">' +
          profileAvatar(c, 'sm') + '<span><b>' + esc(c.profileName) + memberBadge(c) + '</b>' +
          '<span>' + esc((c.roles || []).join(', ')) + ' · ' + num(c.contributions) + ' contributions</span></span></button>';
      }).join('') + '</div>'
    : '<p style="color:var(--muted)">No contributors yet.</p>';

  var activityHtml = state.activity.length
    ? '<ul class="activity-list">' + state.activity.map(function(a){
        return '<li><b>' + esc(a.profileName) + '</b> — ' + esc(a.text) +
          ' <span class="when">' + fmtDate(a.createdAt) + '</span></li>';
      }).join('') + '</ul>'
    : '<p style="color:var(--muted)">No activity yet.</p>';

  $('detailWrap').innerHTML =
    '<div class="detail-head">' +
    '<div class="repo-head-row"><div class="repo-title repo-title-lg">' + profileAvatar(t, 'sm') +
      '<button type="button" class="repo-owner" data-open-profile="' + esc(t.username) +
      '" data-profile-name="' + esc(t.profileName) + '" data-is-owner="' + (t.isOwner ? '1' : '') + '">' +
      esc(t.profileName) + '</button>' + memberBadge(t) +
      '<span class="repo-slash" aria-hidden="true">/</span>' +
      '<h1>' + esc(t.title) + '</h1>' +
      '<span class="badge badge-visibility">' + (t.visibility === 'followers' ? 'Followers only' : 'Public') + '</span>' +
      '<span class="badges">' + toolBadges(t) + '</span></div>' +
    '<div class="repo-actions">' +
      '<button class="btn btn-outline btn-sm" type="button" data-watch="' + esc(t.id) + '">' +
        icon('eye') + (state.watching[t.id] ? 'Watching' : 'Watch') + ' <span class="count-pill">' + num(t.watchers) + '</span></button>' +
      '<button class="btn btn-outline btn-sm" type="button" data-star="' + esc(t.id) + '">' +
        icon('star', state.starred[t.id]) + (state.starred[t.id] ? 'Starred' : 'Star') + ' <span class="count-pill">' + num(t.stars) + '</span></button>' +
      '<button class="btn btn-outline btn-sm" type="button" data-like="' + esc(t.id) + '">' +
        icon('heart', state.liked[t.id]) + (state.liked[t.id] ? 'Liked' : 'Like') + ' <span class="count-pill">' + num(t.likes) + '</span></button>' +
      (mine ? '' : '<button class="btn btn-outline btn-sm" type="button" data-follow="' + esc(t.username) + '">' +
        icon('people') + (state.followed[t.username] ? 'Following' : 'Follow') + '</button>') +
      ((mine || isOwnerUser)
        ? '<button class="btn btn-outline btn-sm" type="button" data-edit-tool="' + esc(t.id) + '">Edit tool</button>' +
          '<button class="btn btn-danger btn-sm" type="button" data-delete-own="' + esc(t.id) + '">Delete tool</button>'
        : '') +
    '</div></div>' +
    ((mine || isOwnerUser)
      ? '<form id="editToolForm" class="edit-tool-form hidden"><h3 class="gh-h3">Edit tool</h3>' +
        '<div class="rel-grid"><div class="field"><label for="etTitle">Tool name</label>' +
        '<input type="text" id="etTitle" maxlength="90" value="' + esc(t.title) + '"></div>' +
        '<div class="field"><label for="etCategory">Category</label><select id="etCategory">' +
        CATEGORIES.map(function(c){ return '<option' + (c === t.category ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') +
        '</select></div></div>' +
        '<div class="field"><label for="etDesc">Description</label>' +
        '<textarea id="etDesc" maxlength="2000">' + esc(t.description) + '</textarea></div>' +
        '<div class="field"><label for="etReadme">README.md</label>' +
        '<textarea id="etReadme" maxlength="8000" rows="8">' + esc(t.readme || '') + '</textarea></div>' +
        '<div class="rel-grid"><div class="field"><label for="etTopics">Topics (comma separated)</label>' +
        '<input type="text" id="etTopics" value="' + esc(t.topics || '') + '"></div>' +
        '<div class="field"><label for="etLang">Language</label>' +
        '<input type="text" id="etLang" maxlength="40" value="' + esc(t.language || '') + '"></div>' +
        '<div class="field"><label for="etLicense">License</label><select id="etLicense">' +
        ['','MIT','Apache-2.0','GPL-3.0','BSD-3-Clause','Unlicense','Proprietary','Other'].map(function(l){
          return '<option value="' + esc(l) + '"' + (l === (t.license || '') ? ' selected' : '') + '>' + (l || 'No license') + '</option>';
        }).join('') + '</select></div>' +
        '<div class="field"><label for="etVis">Visibility</label><select id="etVis">' +
        '<option value="public"' + (t.visibility !== 'followers' ? ' selected' : '') + '>Public</option>' +
        '<option value="followers"' + (t.visibility === 'followers' ? ' selected' : '') + '>Followers only (VIP)</option>' +
        '</select></div></div>' +
        '<button class="btn btn-red" type="submit">Save changes</button> ' +
        '<button class="btn btn-outline" type="button" data-edit-cancel="1">Cancel</button>' +
        '<p class="hint">File yahan change nahi hoti — nayi file ke liye neeche New Version upload karo, Owner review hoga.</p></form>'
      : '') +
    '<p class="repo-sub">@' + esc(t.username) + ' · ' + fmtDate(t.createdAt) +
      (t.language ? ' · <span class="lang-dot" aria-hidden="true"></span>' + esc(t.language) : '') +
      (t.version ? ' · v' + esc(t.version) : '') + '</p>' +
    topicChips(t.topics) +
    '<nav class="repo-tabs" aria-label="Tool sections">' +
      '<button type="button" class="repo-tab active" data-scroll="readmeSection">' + icon('code') + 'Code</button>' +
      '<button type="button" class="repo-tab" data-scroll="issuesSection">' + icon('issue') + 'Issues <span class="count-pill">' + feed.length + '</span></button>' +
      '<button type="button" class="repo-tab" data-scroll="releasesSection">' + icon('tag') + 'Releases <span class="count-pill">' + state.releases.length + '</span></button>' +
      '<button type="button" class="repo-tab" data-scroll="contribSection">' + icon('people') + 'Contributors</button>' +
      '<button type="button" class="repo-tab" data-scroll="activitySection">' + icon('clock') + 'Activity</button>' +
    '</nav></div>' +
    '<div class="detail-grid"><div>' +
      '<div class="tool-files" id="filesSection">' +
        '<div class="tool-files-head"><span>' + icon('repo') + 'Files</span>' +
        '<span class="tool-files-count" id="toolFilesCount">Loading…</span></div>' +
        '<div id="toolFilesBox"><div class="loading">Loading files…</div></div>' +
      '</div>' +
      '<div class="readme-box" id="readmeSection"><div class="readme-head">README.md</div><div class="readme-body">' +
        (t.readme ? renderReadme(t.readme)
                  : '<p style="color:var(--muted)">The uploader has not written a README yet.</p>') +
      '</div></div>' +
      '<h2 class="gh-h2" id="releasesSection">Releases (' + state.releases.length + ')</h2>' +
      releasesHtml +
      (mine || isOwnerUser
        ? '<h3 class="gh-h3">Upload a New Version</h3>' +
          '<form id="releaseForm"><div class="rel-grid">' +
          '<div class="field"><label for="relVersion">New version</label>' +
          '<input type="text" id="relVersion" maxlength="20" placeholder="e.g. 1.1.0"></div>' +
          '<div class="field"><label for="relNotes">Release notes</label>' +
          '<input type="text" id="relNotes" maxlength="2000" placeholder="What changed in this version?"></div></div>' +
          '<div class="field"><label>Version file (maximum 1 GB' + (isOwnerUser ? ', Owner Drive mein save hogi — connect nahi karna' : ', saved in your own Drive') + ')</label>' +
          '<div class="file-pick"><input type="file" id="relFile"></div></div>' +
          '<button class="btn btn-red" type="submit" id="releaseSubmit">Publish New Version</button>' +
          '<p class="hint" style="color:var(--muted);font-size:13px">Members watching this tool will get a notice about the new version.</p></form>'
        : '') +
      '<h2 class="gh-h2" id="issuesSection">Issues (' + feed.length + ')</h2>' +
      
      feedHtml +
      '<h3 class="gh-h3">Open an Issue</h3>' +
      '<p style="color:var(--muted)">Found a bug or a problem? Open an issue — it will appear above with an ISSUE tag.</p>' +
      '<form id="issueForm"><div class="field"><label for="issueTitle">Issue title</label>' +
      '<input type="text" id="issueTitle" maxlength="120" placeholder="Short title of the problem"></div>' +
      '<div class="field"><label for="issueBody">Issue detail</label>' +
      '<textarea id="issueBody" maxlength="2000" placeholder="What happened? Steps to reproduce, error messages, your system…"></textarea></div>' +
      '<button class="btn btn-red" type="submit">Open Issue</button></form>' +
      (state.related.length
        ? '<h2 class="gh-h2" id="relatedSection">Related tools</h2>' +
          '<div class="tool-grid related-grid">' +
          state.related.map(function(rt){ return toolCard(rt); }).join('') + '</div>'
        : '') +
      '<h2 class="gh-h2" id="contribSection">Contributors</h2>' + contribHtml +
      '<h2 class="gh-h2" id="activitySection">Activity</h2>' + activityHtml +
    '</div>' +
    '<aside class="side-box"><h3>About</h3><p class="about-desc">' + esc(t.description) + '</p>' + topicChips(t.topics) +
      '<div class="kv"><span>Category</span><b>' + esc(t.category) + '</b></div>' +
      (t.language ? '<div class="kv"><span>Language</span><b>' + esc(t.language) + '</b></div>' +
        '<div class="lang-box lang-box-side">' + languagesBar([t]) + '</div>' : '') +
      (t.license ? '<div class="kv"><span>License</span><b>' + esc(t.license) + '</b></div>' : '') +
      (t.version ? '<div class="kv"><span>Latest version</span><b>v' + esc(t.version) + '</b></div>' : '') +
      '<div class="kv"><span>Open issues</span><b>' + num(t.openIssues) + '</b></div>' +
      '<div class="kv"><span>Stars</span><b>' + num(t.stars) + '</b></div>' +
      '<div class="kv"><span>Watching</span><b>' + num(t.watchers) + '</b></div>' +
      '<div class="kv"><span>Downloads</span><b id="detailDownloads">' + num(t.downloads) + '</b></div>' +
      '<div class="kv"><span>Views</span><b>' + num(t.views) + '</b></div>' +
      '<div class="kv"><span>Likes</span><b id="detailLikes">' + num(t.likes) + '</b></div>' +
      '<div class="kv"><span>File size</span><b>' + fmtSize(t.fileSize) + '</b></div>' +
      '<div class="kv"><span>Uploaded</span><b>' + fmtDate(t.createdAt) + '</b></div>' +
      '<div class="kv"><span>Status</span><b>' + (t.status === 'approved' ? 'Approved' : 'Pending Owner review') + '</b></div>' +
      '<div style="height:14px"></div>' +
      '<button class="btn btn-red" type="button" data-download="' + esc(t.id) + '">' + icon('download') + 'Download</button>' +
      '<button class="btn btn-outline" type="button" data-share="' + esc(t.id) + '">' + icon('share') + 'Share Tool</button>' +
      '<button class="btn btn-outline" type="button" data-star="' + esc(t.id) + '">' +
        icon('star', state.starred[t.id]) + (state.starred[t.id] ? 'Starred' : 'Star') + '</button>' +
      '<button class="btn btn-outline" type="button" data-watch="' + esc(t.id) + '">' +
        icon('eye') + (state.watching[t.id] ? 'Watching' : 'Watch') + '</button>' +
      (mine ? '' : '<button class="btn btn-outline" type="button" data-report="' + esc(t.id) + '">' + icon('flag') + 'Report to Owner</button>') +
      '<p style="font-size:13px;color:var(--muted);margin:8px 0 0">Guests can read this page, its README and issues. Downloading, sharing, starring, watching and opening issues need a NullAll account. This file is stored in the uploader&rsquo;s own Google Drive — if they delete it or make it private, downloads stop. Warning: anyone who gets the download link can download, even without an account, so never share your download link outside NullAll.</p>' +
    '</aside></div>';

  var etForm = $('editToolForm');
  if (etForm) etForm.addEventListener('submit', function(e){
    e.preventDefault();
    runBusy('editTool:'+t.id, e.target.querySelector('button[type="submit"]'), 'Loading...', function(){
      return api('editTool', {toolId:t.id, title:$('etTitle').value.trim(),
        description:$('etDesc').value.trim(), readme:$('etReadme').value,
        topics:$('etTopics').value.trim(), language:$('etLang').value.trim(),
        license:$('etLicense').value, category:$('etCategory').value,
        visibility:$('etVis').value});
    }).then(function(res){
      toast(res.message || 'Tool update ho gaya hai.');
      openTool(t.id, true); loadTools();
    }).catch(function(err){ toast(err.message); });
  });
  $('issueForm').addEventListener('submit', function(e){
    e.preventDefault();
    if (!requireLogin('open issues')) return;
    var title = $('issueTitle').value.trim(), body = $('issueBody').value.trim();
    if (!title || !body) { toast('Please write an issue title and detail.'); return; }
    runBusy('issue:'+t.id, e.target.querySelector('button[type="submit"]'), 'Loading...', function(){
      return api('createIssue', {toolId:t.id, title:title, body:body});
    }).then(function(){
      openTool(t.id, true);
      toast('Issue opened.');
    }).catch(function(err){ toast(err.message); });
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-issue-comment]'), function(form){
    form.addEventListener('submit', function(e){
      e.preventDefault();
      if (!requireLogin('comment on issues')) return;
      var text = form.querySelector('textarea').value.trim();
      if (!text) { toast('Please write a comment first.'); return; }
      runBusy('comment:'+form.getAttribute('data-issue-comment'),
        form.querySelector('button[type="submit"]'), 'Loading...', function(){
          return api('commentIssue', {issueId:form.getAttribute('data-issue-comment'), text:text});
        }).then(function(){ openTool(t.id, true); toast('Comment posted on the issue.'); })
        .catch(function(err){ toast(err.message); });
    });
  });
  var relForm = $('releaseForm');
  if (relForm) relForm.addEventListener('submit', function(e){
    e.preventDefault();
    if (!requireLogin('upload new versions')) return;
    var version = $('relVersion').value.trim().replace(/^v/i, '');
    var notes = $('relNotes').value.trim();
    var file = $('relFile').files[0];
    if (!/^[0-9]+(\.[0-9]+){0,3}([.-][A-Za-z0-9]+)?$/.test(version)) {
      toast('Version aisa likho: 1.1.0'); return;
    }
    if (!file) { toast('Please choose the new version file. Maximum size is 1 GB.'); return; }
    if (file.size === 0 || file.size > MAX_FILE) { toast('File empty hai ya 1 GB se bari hai.'); return; }
    var btn = $('releaseSubmit');
    if (btn.getAttribute('data-loading') === '1') return;
    setBtnLoading(btn, true, 'Loading... Uploading new version');
    if (isOwnerUser()) {
      ownerUpload(file, 'release', function(p){
        btn.innerHTML = spinnerHtml('Uploading new version… ' + p + '%');
      }).then(function(up){
        return api('addRelease', {toolId:t.id, version:version, notes:notes,
          fileId:up.fileId, fileName:file.name, fileSize:file.size,
          proof:up.proof, ownerDrive:true});
      }).then(function(){
        toast('Version ' + version + ' published. Watchers have been notified.');
        openTool(t.id); loadTools();
      }).then(function(){ setBtnLoading(btn, false); })
      .catch(function(err){ setBtnLoading(btn, false); toast(err.message); });
      return;
    }
    var start = ensureDriveToken();
    start.then(function(){ return findOrCreateUserFolder(state.user.username); })
      .then(function(folderId){
        return getUploadProof('release').then(function(proof){
          return resumableUpload(file, folderId, function(p){
            btn.innerHTML = spinnerHtml('Uploading new version… ' + p + '%');
          }, {nullallProof: proof}).then(function(fileId){ return {fileId:fileId, proof:proof}; });
        });
      })
      .then(function(up){ return makeFileAnyoneReader(up.fileId).then(function(){ return up; }); })
      .then(function(up){
        return api('addRelease', {toolId:t.id, version:version, notes:notes,
          fileId:up.fileId, fileName:file.name, fileSize:file.size, proof:up.proof});
      })
      .then(function(){
        toast('Version ' + version + ' published. Watchers have been notified.');
        openTool(t.id); loadTools();
      })
      .then(function(){ setBtnLoading(btn, false); })
      .catch(function(err){
        setBtnLoading(btn, false);
        toast(err.message);
      });
  });
  loadToolFiles(t.id);
}

/* Tool ki saari files (listToolFiles) — naam path ke saath, size,
   har file ka download (login lazmi). Lambi list capped render. */
var toolFilesShowLimit = 200;
function loadToolFiles(toolId){
  var box = $('toolFilesBox'), count = $('toolFilesCount');
  if (!box) return;
  toolFilesShowLimit = 200;
  api('listToolFiles', {toolId:toolId}).then(function(res){
    if (!state.detail || state.detail.id !== toolId) return;
    var files = res.files || [];
    state.toolFiles = files;
    if (count) count.textContent = files.length +
      (files.length === 1 ? ' file' : ' files');
    renderToolFiles();
  }).catch(function(err){
    if (count) count.textContent = '';
    box.innerHTML = '<p class="tool-files-empty">Files list load nahi ho saki. ' +
      esc(err.message || '') + '</p>';
  });
}
function renderToolFiles(){
  var box = $('toolFilesBox');
  if (!box) return;
  var files = state.toolFiles || [];
  if (!files.length) {
    box.innerHTML = '<p class="tool-files-empty">Is tool ki file list khaali hai.</p>';
    return;
  }
  var shown = files.slice(0, toolFilesShowLimit);
  box.innerHTML = '<ul class="tool-files-list">' + shown.map(function(f){
    return '<li class="tool-file-row">' +
      '<span class="tool-file-name" title="' + esc(f.fileName) + '">' +
        icon('repo') + esc(f.fileName) + '</span>' +
      '<span class="tool-file-size">' + fmtSize(f.fileSize) + '</span>' +
      '<span class="tool-file-date">' + fmtDate(f.createdAt) + '</span>' +
      '<button class="btn btn-outline btn-sm" type="button" data-file-download="' +
        esc(f.id) + '">' + icon('download') + 'Download</button></li>';
  }).join('') + '</ul>' +
  (files.length > shown.length
    ? '<p class="hint">Pehli ' + shown.length + ' files dikhai ja rahi hain — kul ' +
      files.length + ' files. <button class="auth-link" type="button" id="toolFilesMore">Aur dikhao</button></p>'
    : '');
  var more = $('toolFilesMore');
  if (more) more.addEventListener('click', function(){
    toolFilesShowLimit += 500; renderToolFiles();
  });
}
function doDownloadToolFile(fileRecordId, btn){
  if (!requireLogin('download tools')) return;
  return runBusy('filedl:' + fileRecordId, btn, 'Loading...', function(){
    return api('downloadToolFile', {fileRecordId:fileRecordId}).then(function(res){
      var url = safeDriveUrl(res.downloadUrl);
      if (url) {
        window.open(url, '_blank', 'noopener');
        toast('Download started' + (res.fileName ? ': ' + res.fileName : '') + '.');
      } else {
        toast('The download link could not be created. The file may have been deleted or made private by its uploader.');
      }
    }).catch(function(err){ toast(err.message); });
  });
}

/* ---------------- profile ---------------- */
function openProfile(username, profileName, isOwner){
  state.profile = {username:username, profileName:profileName || username, isOwner:!!isOwner};
  showView('profile');
  $('profileWrap').innerHTML = skeletonRows(2);
  $('profileWrap').setAttribute('aria-busy','true');
  api('getProfile', {username:username}).then(function(res){
    if (res.profile) {
      state.profile = res.profile;
      if (res.profile.followingByMe) state.followed[username] = true;
    }
    state.pinnedTools = res.pinnedTools || [];
    state.pinnedIds = res.pinnedIds || state.pinnedTools.map(function(t){ return t.id; });
    state.manualPins = !!res.manualPins;
    state.profileTools = res.tools || [];
    state.starredTools = res.starredTools || [];
    state.activityDays = res.activityDays || {};
    state.profileActivity = res.activity || [];
    (res.tools || []).forEach(function(t){
      if (t.starredByMe) state.starred[t.id] = true;
      if (t.watchingByMe) state.watching[t.id] = true;
    });
    $('profileWrap').removeAttribute('aria-busy');
    renderProfile(res.tools || []);
  }).catch(function(err){
    $('profileWrap').removeAttribute('aria-busy');
    $('profileWrap').innerHTML = errorBox('Could not load profile', err,
      'data-retry-profile="' + esc(username) + '"');
  });
}
function peopleList(list, emptyText){
  if (!list || !list.length) return '<p style="color:var(--muted)">' + emptyText + '</p>';
  return '<div class="people-row" style="margin-bottom:16px">' + list.map(function(u){
    return '<button type="button" class="person-card' + (u.isVip && !u.isOwner ? ' vip-card' : '') + '" data-open-profile="' + esc(u.username) +
      '" data-profile-name="' + esc(u.profileName) + '" data-is-owner="' + (u.isOwner ? '1' : '') + '">' +
      profileAvatar(u, 'sm') + '<span><b>' + esc(u.profileName) + memberBadge(u) + '</b>' +
      '<span>@' + esc(u.username) + '</span></span></button>';
  }).join('') + '</div>';
}
var LANG_COLORS = ['#c8102e','#3572A5','#f1e05a','#00ADD8','#dea584','#89e051',
  '#b07219','#701516','#2b7489','#e34c26','#563d7c','#3178c6'];
function languagesBar(tools){
  var counts = Object.create(null), total = 0;
  (tools || []).forEach(function(t){
    var lang = String(t.language || '').trim();
    if (!lang) return;
    counts[lang] = (counts[lang] || 0) + 1; total++;
  });
  var langs = Object.keys(counts).sort(function(a,b){ return counts[b] - counts[a]; });
  if (!total || !langs.length) return '';
  var bar = langs.map(function(lang, i){
    var pct = Math.round(counts[lang] / total * 1000) / 10;
    return '<span style="width:' + pct + '%;background:' +
      LANG_COLORS[i % LANG_COLORS.length] + '" title="' + esc(lang) + ' ' + pct + '%"></span>';
  }).join('');
  var legend = langs.map(function(lang, i){
    var pct = Math.round(counts[lang] / total * 1000) / 10;
    return '<span class="lang-legend"><span class="lang-dot" style="background:' +
      LANG_COLORS[i % LANG_COLORS.length] + '"></span><b>' + esc(lang) + '</b> ' + pct + '%</span>';
  }).join('');
  return '<div class="lang-bar" role="img" aria-label="Languages: ' +
    esc(langs.join(', ')) + '">' + bar + '</div><div class="lang-legends">' + legend + '</div>';
}
function contributionGraph(days){
  days = days || {};
  var today = new Date(); today.setHours(0,0,0,0);
  var start = new Date(today); start.setDate(start.getDate() - 181);
  start.setDate(start.getDate() - start.getDay()); /* Sunday se shuru */
  var cells = [], total = 0, d = new Date(start);
  while (d <= today) {
    var key = d.getFullYear() + '-' +
      String(d.getMonth() + 1).padStart(2, '0') + '-' +
      String(d.getDate()).padStart(2, '0');
    var n = num(days[key]); total += n;
    var lvl = n === 0 ? 0 : n === 1 ? 1 : n === 2 ? 2 : n <= 4 ? 3 : 4;
    cells.push('<span class="cg-cell cg-' + lvl + '" title="' + n +
      ' contribution' + (n === 1 ? '' : 's') + ' on ' + fmtDate(key) + '"></span>');
    d.setDate(d.getDate() + 1);
  }
  return '<section class="contrib-box" aria-label="Contribution activity">' +
    '<h2 class="gh-h2" style="margin-top:0">' + total + ' contribution' +
    (total === 1 ? '' : 's') + ' in the last 6 months</h2>' +
    '<div class="cg-scroll"><div class="cg-grid">' + cells.join('') + '</div></div>' +
    '<div class="cg-legend">Less <span class="cg-cell cg-0"></span><span class="cg-cell cg-1"></span>' +
    '<span class="cg-cell cg-2"></span><span class="cg-cell cg-3"></span><span class="cg-cell cg-4"></span> More' +
    '<span class="cg-note">Asal activity: tool uploads, releases, issues aur stars.</span></div></section>';
}
function profileReadmeHtml(p, mine){
  var readme = (mine && state.user && state.user.profileReadme != null)
    ? state.user.profileReadme : (p.profileReadme || '');
  var head = '<div class="profile-readme-head"><span class="mono">' +
    esc(p.profileName) + ' <span class="repo-slash">/</span> README.md</span>' +
    (mine ? '<button class="btn btn-outline btn-sm" type="button" id="editProfileReadmeBtn">' +
      icon('pencil') + (readme ? 'Edit README' : 'Add README') + '</button>' : '') + '</div>';
  if (!readme && !mine) return '';
  var body = readme
    ? '<div class="readme-body profile-readme-body" id="profileReadmeView">' +
      renderReadme(readme) + '</div>'
    : '<div class="profile-readme-empty" id="profileReadmeView">' +
      '<h3>' + icon('book') + ' Apni profile README likho</h3>' +
      '<p>GitHub profile README ki tarhan — apne baare mein, apne tools, skills aur links. ' +
      'Profile khulne par sab se upar yehi dikhegi.</p></div>';
  var editor = mine
    ? '<div class="hidden" id="profileReadmeEditor">' +
      '<div class="readme-tabs" role="tablist" aria-label="Profile README editor">' +
      '<button type="button" class="readme-tab active" id="prWriteTab" role="tab" aria-selected="true">Write</button>' +
      '<button type="button" class="readme-tab" id="prPreviewTab" role="tab" aria-selected="false">Preview</button></div>' +
      '<textarea id="profileReadmeText" maxlength="20000" rows="12" ' +
      'placeholder="# Hi, main ek security researcher hoon&#10;&#10;Mere tools, skills aur kaam yahan likho…">' +
      esc(readme) + '</textarea>' +
      '<div class="readme-preview readme-body hidden" id="profileReadmePreview" aria-live="polite"></div>' +
      '<div class="hint"><span id="profileReadmeCount"></span> · Markdown chalta hai: # heading, - list, **bold**, `code`, ``` code block ```, [link](https://example.com). Paste normal hai.</div>' +
      '<div class="editor-actions"><button class="btn btn-red btn-sm" type="button" id="saveProfileReadmeBtn">Save README</button>' +
      '<button class="btn btn-outline btn-sm" type="button" id="cancelProfileReadmeBtn">Cancel</button></div></div>'
    : '';
  return '<section class="profile-readme" id="profileReadmeCard" aria-label="Profile README">' +
    head + body + editor + '</section>';
}
function pinnedCard(t, mine, idx, total){
  var controls = mine
    ? '<div class="pin-controls">' +
      '<span class="pin-grip" title="Drag karke aage peeche karo" aria-hidden="true">' + icon('grip') + '</span>' +
      '<button type="button" class="pin-btn" data-pin-move="-1" data-pin-id="' + esc(t.id) + '"' +
      (idx === 0 ? ' disabled' : '') + ' aria-label="Move pin up" title="Upar karo">↑</button>' +
      '<button type="button" class="pin-btn" data-pin-move="1" data-pin-id="' + esc(t.id) + '"' +
      (idx === total - 1 ? ' disabled' : '') + ' aria-label="Move pin down" title="Neeche karo">↓</button>' +
      '<button type="button" class="pin-btn" data-pin-remove="' + esc(t.id) +
      '" aria-label="Unpin tool" title="Unpin">' + icon('x') + '</button></div>'
    : '';
  return '<div class="pin-wrap"' + (mine ? ' draggable="true" data-pin-wrap="' + esc(t.id) + '"' : '') + '>' +
    controls + toolCard(t) + '</div>';
}
function renderProfile(tools){
  var p = state.profile;
  var mine = state.user && state.user.username === p.username;
  if (mine) { p.profileName = state.user.profileName; p.isOwner = !!state.user.isOwner; p.isVip = !!state.user.isVip; p.profileImageUrl = state.user.profileImageUrl || ''; p.bio = state.user.bio || p.bio || ''; }
  var totalDownloads = tools.reduce(function(s,t){ return s + num(t.downloads); }, 0);
  var pinnedIds = state.pinnedIds || [];
  $('profileWrap').innerHTML =

    '<div class="gh-profile"><div class="profile-head' + (p.isVip && !p.isOwner ? ' vip-head' : '') + '">' + profileAvatar(p, 'lg') +
    '<div style="flex:1;min-width:240px"><h1>' + esc(p.profileName) + memberBadge(p) + '</h1>' +
    '<div class="uname">@' + esc(p.username) + ' · ' + tools.length + ' tool' + (tools.length === 1 ? '' : 's') +
    ' · ' + num(totalDownloads) + ' total downloads · ' + num(p.followers) + ' followers · ' +
    num(p.following) + ' following</div>' +
    (p.bio ? '<p class="profile-bio">' + esc(p.bio) + '</p>' : '') +
    (mine
      ? '<form id="profileImageForm" style="margin-top:18px;max-width:420px">' +
        '<div class="field"><label for="profileImageFile">' + icon('image') + ' Profile image (maximum ' +
        (p.isOwner ? '10' : '5') + ' MB — PNG, JPG, GIF, WebP, BMP, AVIF, SVG, ICO, TIFF, HEIC)</label>' +
        '<input type="file" id="profileImageFile" accept="image/*,.heic,.heif,.tif,.tiff">' +
        '<div class="hint">Drag &amp; drop karo ya click karke chuno. Har kisam ki image chalegi, animated GIF bhi chalti rahegi. Image aap ki apni Google Drive mein save hoti hai.</div></div>' +
        '<button class="btn" type="submit" id="profileImageSubmit">' + icon('upload') + 'Upload Profile Image</button>' +
        (safeProfileImageUrl(p.profileImageUrl)
          ? ' <button class="btn btn-outline" type="button" id="removeProfileImageBtn">' + icon('x') + 'Remove Image</button>' : '') +
        '</form>'
      : '') +
    (mine
      ? '<form id="editProfileForm" style="margin-top:18px;max-width:420px">' +
        (p.isOwner
          ? '<div class="hint">Your profile name <b>OWNER</b> is permanent and cannot be changed. Your username @' + esc(p.username) + ' is permanent too.</div>'
          : '<div class="field"><label for="editProfileName">Profile name</label>' +
            '<input type="text" id="editProfileName" maxlength="40" value="' + esc(p.profileName) + '">' +
            '<div class="hint">Your username @' + esc(p.username) + ' is permanent and cannot change.</div></div>') +
        '<div class="field"><label for="editBio">Bio</label>' +
        '<textarea id="editBio" maxlength="160" rows="2" placeholder="Tell people about yourself">' +
        esc(p.bio || '') + '</textarea><div class="hint">Maximum 160 characters.</div></div>' +
        '<button class="btn" type="submit">Save profile</button> ' +
        '<button class="btn btn-outline" type="button" data-open-settings="profile">' + icon('gear') + 'Settings</button></form>'
      : '<div style="margin-top:18px"><button class="btn btn-follow" type="button" data-follow="' + esc(p.username) + '">' +
        icon('people') + (state.followed[p.username] ? 'Unfollow' : 'Follow') + '</button></div>') +
    '</div></div><div class="gh-profile-main">' +
    '<nav class="profile-tabs" aria-label="Profile sections">' +
      '<button type="button" class="profile-tab active" data-scroll="profileOverview">' + icon('repo') + 'Overview</button>' +
      '<button type="button" class="profile-tab" data-scroll="profileTools">' + icon('code') + 'Tools <span class="count-pill">' + tools.length + '</span></button>' +
      '<button type="button" class="profile-tab" data-scroll="profileStarred">' + icon('star') + 'Stars <span class="count-pill">' + state.starredTools.length + '</span></button>' +
      '<button type="button" class="profile-tab" data-scroll="profileFollowers">' + icon('people') + 'Followers <span class="count-pill">' + num(p.followers) + '</span></button>' +
      '<button type="button" class="profile-tab" data-scroll="profileActivity">' + icon('clock') + 'Activity</button>' +
    '</nav><div id="profileOverview"></div>' +
    profileReadmeHtml(p, mine) +
    (p.analytics
      ? '<div class="vip-analytics"><h2>' + icon('star', true) + (p.isOwner ? ' Your Owner Analytics' : ' Your VIP Analytics') + '</h2>' +
        (state.user && !state.user.isOwner && state.user.vipExpiresAt
          ? '<p style="margin-bottom:12px">VIP active until <b>' + esc(fmtDate(state.user.vipExpiresAt)) + '</b> — $10/month, renew before expiry to keep VIP features.</p>' : '') +
        '<div class="nums">' +
        '<div><b>' + num(p.analytics.totalDownloads) + '</b><span>Total downloads</span></div>' +
        '<div><b>' + num(p.analytics.totalStars) + '</b><span>Total stars</span></div>' +
        '<div><b>' + num(p.analytics.totalLikes) + '</b><span>Total likes</span></div>' +
        '<div><b>' + num(p.analytics.toolsCount) + '</b><span>Tools</span></div>' +
        '<div><b>' + num(p.analytics.followers) + '</b><span>Followers</span></div>' +
        '</div><p style="margin:10px 0 0;font-size:13px">Only you can see these numbers.</p></div>'
      : '') +
    '<div class="section-head pin-head"><h2 class="gh-h2">Pinned</h2>' +
    (mine && tools.length
      ? '<button class="btn btn-outline btn-sm" type="button" id="customizePinsBtn">' +
        icon('pin') + 'Customize your pins</button>' : '') + '</div>' +
    (mine && tools.length
      ? '<div class="pin-customize hidden" id="pinCustomize">' +
        '<p class="hint" style="margin:0 0 10px">Zyada se zyada 6 tools pin karo. Order badalne ke liye card ko <b>drag</b> karo, ya ↑ ↓ button dabao — mobile par bhi asaan hai.</p>' +
        tools.map(function(t){
          var on = pinnedIds.indexOf(t.id) !== -1;
          return '<label class="pin-pick"><input type="checkbox" data-pin-pick="' + esc(t.id) + '"' +
            (on ? ' checked' : '') + '><span><b>' + esc(t.title) + '</b>' +
            '<span>' + esc(t.description || '') + '</span></span></label>';
        }).join('') +
        '<div class="editor-actions"><button class="btn btn-red btn-sm" type="button" id="savePinsBtn">Save pins</button>' +
        '<button class="btn btn-outline btn-sm" type="button" id="cancelPinsBtn">Cancel</button></div></div>'
      : '') +
    (state.pinnedTools.length
      ? '<div class="tool-grid pinned-grid" id="pinnedGrid">' +
        state.pinnedTools.map(function(t, idx){
          return pinnedCard(t, mine, idx, state.pinnedTools.length);
        }).join('') + '</div>'
      : '<div class="empty"><h3>No pinned tools yet</h3><p>' +
        (mine ? 'Apne best tools yahan pin karo — Customize your pins dabao.'
              : 'This profile has not pinned a tool yet.') + '</p></div>') +
    contributionGraph(state.activityDays) +
    (languagesBar(tools)
      ? '<h2 class="gh-h2">Languages</h2><div class="lang-box">' + languagesBar(tools) + '</div>' : '') +
    '<h2 class="gh-h2" id="profileTools">Tools</h2>' +
    (tools.length
      ? '<div class="tool-grid">' + tools.map(function(t){
          return toolCard(t, mine ? {pin: pinnedIds.indexOf(t.id) !== -1} : null);
        }).join('') + '</div>'
      : '<div class="empty"><h3>No public tools yet</h3><p>' +
        (mine ? 'Upload your first tool — it becomes public after the Owner approves it.'
              : 'This profile has not published a tool yet.') + '</p></div>') +
    '<h2 class="gh-h2" id="profileStarred">Starred tools <span class="count-pill">' +
    state.starredTools.length + '</span></h2>' +
    (state.starredTools.length
      ? '<div class="tool-grid">' + state.starredTools.map(function(t){ return toolCard(t); }).join('') + '</div>'
      : '<p style="color:var(--muted)">No starred tools yet.</p>') +
    '<h2 class="gh-h2" id="profileFollowers">Followers</h2>' +
    '<p style="color:var(--muted)"><b>' + num(p.followers) + '</b> followers · <b>' +
    num(p.following) + '</b> following</p>' +
    peopleList(p.followersList, 'No followers yet.') +
    peopleList(p.followingList, 'Not following anyone yet.') +
    '<h2 class="gh-h2" id="profileActivity">Activity</h2>' +
    (state.profileActivity.length
      ? '<ul class="activity-list">' + state.profileActivity.map(function(a){
          return '<li>' + esc(a.text) + ' <span class="when">' + fmtDate(a.createdAt) + '</span></li>';
        }).join('') + '</ul>'
      : '<p style="color:var(--muted)">No activity yet.</p>') + '</div></div>';

  var form = $('editProfileForm');
  if (form) form.addEventListener('submit', function(e){
    e.preventDefault();
    var nameEl = $('editProfileName');
    var name = nameEl ? nameEl.value.trim().replace(/\s+/g, ' ') : p.profileName;
    if (!p.isOwner && (name.length < 2 || name.length > 40)) { toast('Profile name must be 2–40 characters.'); return; }
    if (isReservedName(name) && !(state.user && state.user.isOwner)) {
      toast('That profile name is reserved. OWNER and VIP names cannot be used.'); return;
    }
    runBusy('editProfile', e.target.querySelector('button[type="submit"]'), 'Loading...', function(){
      return api('updateProfile', {profileName:name, bio:$('editBio').value.trim()});
    }).then(function(res){
      if (res.user) state.user = res.user;
      renderHeader(); openProfile(p.username, name, p.isOwner); loadTools();
      toast('Profile updated.');
    }).catch(function(err){ toast(err.message); });
  });
  var imgForm = $('profileImageForm');
  if (imgForm) imgForm.addEventListener('submit', function(e){
    e.preventDefault();
    uploadProfileImage($('profileImageFile').files[0], $('profileImageSubmit'), function(){
      openProfile(p.username, p.profileName, p.isOwner);
    });
  });
  var removeImgBtn = $('removeProfileImageBtn');
  if (removeImgBtn) removeImgBtn.addEventListener('click', function(){
    removeProfileImage(function(){ openProfile(p.username, p.profileName, p.isOwner); }, removeImgBtn);
  });
  bindProfileReadme(p, mine);
  bindPins(p, mine, tools);
}
function bindProfileReadme(p, mine){
  if (!mine) return;
  var editBtn = $('editProfileReadmeBtn'), editor = $('profileReadmeEditor'),
      view = $('profileReadmeView'), ta = $('profileReadmeText');
  if (!editBtn || !editor || !ta) return;
  bindReadmeTabs(ta, $('profileReadmePreview'), $('prWriteTab'), $('prPreviewTab'));
  function count(){
    var c = $('profileReadmeCount');
    if (c) c.textContent = ta.value.length + ' / 20000 characters';
  }
  ta.addEventListener('input', count); count();
  editBtn.addEventListener('click', function(){
    editor.classList.remove('hidden');
    if (view) view.classList.add('hidden');
    editBtn.classList.add('hidden'); ta.focus();
  });
  $('cancelProfileReadmeBtn').addEventListener('click', function(){
    openProfile(p.username, p.profileName, p.isOwner);
  });
  $('saveProfileReadmeBtn').addEventListener('click', function(){
    var btn = $('saveProfileReadmeBtn');
    runBusy('profileReadme', btn, 'Loading... Saving', function(){
      return api('updateProfile', {profileName:p.profileName, profileReadme:ta.value});
    }).then(function(res){
      if (res.user) state.user = res.user;
      toast('Profile README saved.');
      openProfile(p.username, p.profileName, p.isOwner);
    }).catch(function(err){ toast(err.message); });
  });
}
function savePinOrder(ids, p){
  return api('setPinOrder', {toolIds:ids}).then(function(res){
    state.pinnedIds = res.pinnedIds || ids;
    state.manualPins = true;
    openProfile(p.username, p.profileName, p.isOwner);
    toast('Pinned tools updated.');
  }).catch(function(err){ toast(err.message); });
}
function bindPins(p, mine, tools){
  if (!mine) return;
  var customizeBtn = $('customizePinsBtn'), panel = $('pinCustomize');
  if (customizeBtn && panel) {
    customizeBtn.addEventListener('click', function(){
      panel.classList.toggle('hidden');
    });
    $('cancelPinsBtn').addEventListener('click', function(){
      panel.classList.add('hidden');
    });
    Array.prototype.forEach.call(panel.querySelectorAll('[data-pin-pick]'), function(cb){
      cb.addEventListener('change', function(){
        var picked = panel.querySelectorAll('[data-pin-pick]:checked').length;
        if (picked > 6) {
          cb.checked = false;
          toast('Zyada se zyada 6 tools pin ho sakte hain.');
        }
      });
    });
    $('savePinsBtn').addEventListener('click', function(){
      /* Pehle purana order rakho, naye pin aakhir mein. */
      var picked = Array.prototype.map.call(
        panel.querySelectorAll('[data-pin-pick]:checked'),
        function(cb){ return cb.getAttribute('data-pin-pick'); });
      var ordered = (state.pinnedIds || []).filter(function(id){
        return picked.indexOf(id) !== -1;
      }).concat(picked.filter(function(id){
        return (state.pinnedIds || []).indexOf(id) === -1;
      }));
      runBusy('savePins', $('savePinsBtn'), 'Loading... Saving', function(){
        return savePinOrder(ordered, p);
      });
    });
  }
  /* Up / down / unpin buttons (mobile friendly). */
  Array.prototype.forEach.call(document.querySelectorAll('[data-pin-move]'), function(b){
    b.addEventListener('click', function(){
      var ids = state.pinnedTools.map(function(t){ return t.id; });
      var i = ids.indexOf(b.getAttribute('data-pin-id'));
      var j = i + Number(b.getAttribute('data-pin-move'));
      if (i < 0 || j < 0 || j >= ids.length) return;
      var tmp = ids[i]; ids[i] = ids[j]; ids[j] = tmp;
      savePinOrder(ids, p);
    });
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-pin-remove]'), function(b){
    b.addEventListener('click', function(){
      var ids = state.pinnedTools.map(function(t){ return t.id; })
        .filter(function(id){ return id !== b.getAttribute('data-pin-remove'); });
      savePinOrder(ids, p);
    });
  });
  /* Pin / unpin from the Tools list. */
  Array.prototype.forEach.call(document.querySelectorAll('[data-pin-tool]'), function(b){
    b.addEventListener('click', function(){
      var id = b.getAttribute('data-pin-tool');
      var ids = (state.pinnedIds || []).slice();
      if (ids.indexOf(id) !== -1) ids = ids.filter(function(x){ return x !== id; });
      else {
        if (ids.length >= 6) { toast('Zyada se zyada 6 tools pin ho sakte hain. Pehle ek unpin karo.'); return; }
        ids.push(id);
      }
      savePinOrder(ids, p);
    });
  });
  /* Drag & drop reorder (desktop). */
  var dragId = '';
  Array.prototype.forEach.call(document.querySelectorAll('[data-pin-wrap]'), function(w){
    w.addEventListener('dragstart', function(e){
      dragId = w.getAttribute('data-pin-wrap');
      w.classList.add('pin-dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        try { e.dataTransfer.setData('text/plain', dragId); } catch(err){}
      }
    });
    w.addEventListener('dragend', function(){ w.classList.remove('pin-dragging'); });
    w.addEventListener('dragover', function(e){
      if (!dragId || dragId === w.getAttribute('data-pin-wrap')) return;
      e.preventDefault();
      w.classList.add('pin-drop-target');
    });
    w.addEventListener('dragleave', function(){ w.classList.remove('pin-drop-target'); });
    w.addEventListener('drop', function(e){
      e.preventDefault(); e.stopPropagation();
      w.classList.remove('pin-drop-target');
      var targetId = w.getAttribute('data-pin-wrap');
      if (!dragId || dragId === targetId) return;
      var ids = state.pinnedTools.map(function(t){ return t.id; });
      ids.splice(ids.indexOf(dragId), 1);
      ids.splice(ids.indexOf(targetId), 0, dragId);
      dragId = '';
      savePinOrder(ids, p);
    });
  });
}

/* ---------------- actions: download / share / like / follow / report ---------------- */
function safeDriveUrl(url){
  try {
    var u = new URL(String(url || ''));
    if (u.protocol !== 'https:' || u.hostname !== 'drive.google.com' ||
        u.pathname !== '/uc' || u.searchParams.get('export') !== 'download') return '';
    var id = u.searchParams.get('id') || '';
    if (!/^[A-Za-z0-9_-]{10,200}$/.test(id)) return '';
    return 'https://drive.google.com/uc?export=download&id=' + encodeURIComponent(id);
  } catch(e){ return ''; }
}
function doDownload(toolId, btn){
  if (!requireLogin('download tools')) return;
  return runBusy('download:'+toolId, btn, 'Loading...', function(){ return api('download', {toolId:toolId}).then(function(res){
    if (safeDriveUrl(res.downloadUrl)) {
      window.open(safeDriveUrl(res.downloadUrl), '_blank', 'noopener');
      toast('Download started from the uploader\u2019s Drive.');
    } else {
      toast('The download link could not be created. The file may have been deleted or made private by its uploader.');
    }
    if (state.detail && state.detail.id === toolId && typeof res.downloads === 'number') {
      state.detail.downloads = res.downloads;
      var el = $('detailDownloads'); if (el) el.textContent = res.downloads;
    }
    loadTools();
  }).catch(function(err){ toast(err.message); }); });
}
function doShare(toolId, btn){
  if (!requireLogin('share tools')) return;
  return runBusy('share:'+toolId, btn, 'Loading...', function(){ return api('share', {toolId:toolId}).then(function(res){
    $('shareText').value = res.shareUrl || '';
    $('shareSub').textContent = 'Anyone who opens this link can read the tool page. Downloading still needs a NullAll account.';
    $('shareModal').classList.remove('hidden');
  }).catch(function(err){ toast(err.message); }); });
}
function refreshToggleButtons(toolId){
  Array.prototype.forEach.call(document.querySelectorAll('[data-star="' + escSel(toolId) + '"]'), function(b){
    var pill = b.querySelector('.count-pill');
    b.innerHTML = icon('star', state.starred[toolId]) + (state.starred[toolId] ? 'Starred' : 'Star') +
      (pill ? ' <span class="count-pill">' + pill.textContent + '</span>' : '');
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-like="' + escSel(toolId) + '"]'), function(b){
    var pill = b.querySelector('.count-pill');
    b.innerHTML = icon('heart', state.liked[toolId]) + (state.liked[toolId] ? 'Liked' : 'Like') +
      (pill ? ' <span class="count-pill">' + pill.textContent + '</span>' : '');
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-watch="' + escSel(toolId) + '"]'), function(b){
    var pill = b.querySelector('.count-pill');
    b.innerHTML = icon('eye') + (state.watching[toolId] ? 'Watching' : 'Watch') +
      (pill ? ' <span class="count-pill">' + pill.textContent + '</span>' : '');
  });
}
function doLike(toolId, btn){
  if (!requireLogin('like tools')) return;
  return runBusy('like:'+toolId, btn, 'Loading...', function(){ return api('like', {toolId:toolId}).then(function(res){
    state.liked[toolId] = !!res.liked;
    if (state.detail && state.detail.id === toolId && typeof res.likes === 'number') {
      state.detail.likes = res.likes;
      var dl = $('detailLikes'); if (dl) dl.textContent = res.likes;
    }
    refreshToggleButtons(toolId);
    loadTools();
    toast(res.liked ? 'Liked. Thank you for supporting the uploader.' : 'Like removed.');
  }).catch(function(err){ toast(err.message); }); });
}
function doFollow(username, btn){
  if (!requireLogin('follow profiles')) return;
  if (state.user && state.user.username === username) { toast('That is your own profile.'); return; }
  return runBusy('follow:'+username, btn, 'Loading...', function(){ return api('follow', {username:username}).then(function(res){
    state.followed[username] = !!res.following;
    toast(res.following ? 'Following @' + username + '.' : 'Unfollowed @' + username + '.');
    if (!$('view-profile').classList.contains('hidden') &&
        state.profile && state.profile.username === username)
      openProfile(username, state.profile.profileName, state.profile.isOwner);
    Array.prototype.forEach.call(document.querySelectorAll('[data-follow="' + escSel(username) + '"]'), function(b){
      if (b.classList.contains('btn-follow'))
        b.innerHTML = icon('people') + (state.followed[username] ? 'Unfollow' : 'Follow');
      else b.innerHTML = icon('people') + (state.followed[username] ? 'Following' : 'Follow');
    });
  }).catch(function(err){ toast(err.message); }); });
}

function doStar(toolId, btn){
  if (!requireLogin('star tools')) return;
  return runBusy('star:'+toolId, btn, 'Loading...', function(){ return api('star', {toolId:toolId}).then(function(res){
    state.starred[toolId] = !!res.starred;
    if (state.detail && state.detail.id === toolId) state.detail.stars = res.stars;
    refreshToggleButtons(toolId);
    loadTools();
    toast(res.starred ? 'Starred. Thank you for supporting this tool.' : 'Star removed.');
  }).catch(function(err){ toast(err.message); }); });
}
function doWatch(toolId, btn){
  if (!requireLogin('watch tools')) return;
  return runBusy('watch:'+toolId, btn, 'Loading...', function(){ return api('watch', {toolId:toolId}).then(function(res){
    state.watching[toolId] = !!res.watching;
    if (state.detail && state.detail.id === toolId) state.detail.watchers = res.watchers;
    refreshToggleButtons(toolId);
    loadTools();
    toast(res.watching
      ? 'Watching. You will get a notice when a new version is released.'
      : 'Stopped watching this tool.');
  }).catch(function(err){ toast(err.message); }); });
}
function doReleaseDownload(releaseId, btn){
  if (!requireLogin('download tools')) return;
  return runBusy('reldl:'+releaseId, btn, 'Loading...', function(){ return api('downloadRelease', {releaseId:releaseId}).then(function(res){
    if (safeDriveUrl(res.downloadUrl)) {
      window.open(safeDriveUrl(res.downloadUrl), '_blank', 'noopener');
      toast('Version download started from the uploader\u2019s Drive.');
    } else toast('The download link could not be created.');
    if (state.detail) openTool(state.detail.id, true);
  }).catch(function(err){ toast(err.message); }); });
}

/* ---------------- notices (watch updates) ---------------- */
function loadNotices(){
  if (!state.user || !BACKEND_CONNECTED) { state.noticeUnread = 0; return Promise.resolve(); }
  return api('getNotices', {}).then(function(res){
    state.noticeUnread = num(res.unread);
    renderHeader();
    return res;
  }).catch(function(){});
}
function openNotices(){
  if (!requireLogin('see notices')) return;
  $('noticesModal').classList.remove('hidden');
  $('noticesList').innerHTML = skeletonRows(2);
  api('getNotices', {}).then(function(res){
    var list = res.notices || [];
    $('noticesList').innerHTML = list.length ? list.map(function(n){
      return '<div class="notice-item' + (n.isRead ? '' : ' unread') + '">' +
        esc(n.text) + '<br><span style="color:var(--muted);font-size:13px">' +
        fmtDate(n.createdAt) + '</span>' +
        (n.toolId ? ' <button class="btn btn-outline btn-sm" type="button" data-open-tool="' +
          esc(n.toolId) + '">Open Tool</button>' : '') + '</div>';
    }).join('') : '<div class="empty"><h3>No notices yet</h3><p>Watch a tool and its new versions will be announced here.</p></div>';
    return api('markNoticesRead', {});
  }).then(function(){
    state.noticeUnread = 0; renderHeader();
  }).catch(function(err){
    $('noticesList').innerHTML = errorBox('Could not load notices', err, 'data-retry="notices"');
  });
}

/* ---------------- auth ---------------- */
function authError(msg){
  $('authError').innerHTML = msg ? '<div class="form-error">' + esc(msg) + '</div>' : '';
}
/* GitHub-style auth page routing: #login, #signup,
   #forgot-password and #verify-email are full page views
   inside NullAll — never a modal or popup. */
var AUTH_HASHES = {'#login':'login', '#signup':'signup',
  '#forgot-password':'recover', '#verify-email':'verify'};
var currentAuthTab = 'login';
function authHashFor(tab){
  return tab === 'signup' ? '#signup'
    : tab === 'recover' ? '#forgot-password'
    : tab === 'verify' ? '#verify-email' : '#login';
}
function setAuthHash(tab){
  var hash = authHashFor(tab);
  if (window.location.hash !== hash) {
    try { history.pushState(null, '', window.location.pathname + window.location.search + hash); }
    catch(e){ window.location.hash = hash; }
  }
}
function clearAuthHash(){
  if (AUTH_HASHES[window.location.hash]) {
    try { history.pushState(null, '', window.location.pathname + window.location.search); }
    catch(e){}
  }
}
function openAuth(tab, message){
  showView('auth');
  switchAuthTab(tab || 'login');
  authError('');
  if (message) $('authSub').textContent = message;
}
function switchAuthTab(tab){
  if (['login','signup','recover','verify'].indexOf(tab) === -1) tab = 'login';
  currentAuthTab = tab;
  $('view-auth').setAttribute('data-auth-tab', tab);
  $('loginForm').classList.toggle('hidden', tab !== 'login');
  $('signupForm').classList.toggle('hidden', tab !== 'signup');
  $('verifyPane').classList.toggle('hidden', tab !== 'verify');
  $('recoverPane').classList.toggle('hidden', tab !== 'recover');
  $('authTitle').textContent = tab === 'signup' ? 'Welcome to NullAll'
    : tab === 'verify' ? 'Verify your email'
    : tab === 'recover' ? 'Reset your password' : 'Sign in to NullAll';
  $('authSub').textContent = tab === 'signup'
      ? "Let's begin the adventure" 
    : tab === 'verify' ? 'Enter the 20-character OTP sent to your locked email.'
    : tab === 'recover' ? 'Enter your username and we will send a recovery OTP to your locked email.'
    : '4 wrong attempts lock the account for 30 minutes.';
  $('authSwitchText').textContent = tab === 'login' ? 'New to NullAll?'
    : tab === 'signup' ? 'Already have an account?'
    : tab === 'recover' ? 'Remember your password?' : 'Already verified?';
  $('authSwitchBtn').textContent = tab === 'login' ? 'Create an account' : 'Sign in';
  authError('');
  if (tab === 'signup') updateSignupStep();
  if (!$('view-auth').classList.contains('hidden')) {
    setAuthHash(tab);
    var first = $(tab === 'signup' ? ['suEmail','suPassword','suUsername','suProfile'][signupStep]
      : tab === 'verify' ? 'vfCode'
      : tab === 'recover' ? 'rcUsername' : 'liUsername');
    if (first) { try { first.focus({preventScroll:true}); } catch(e){ first.focus(); } }
  }
}
function resetAuthForms(){
  ['loginForm','signupForm','verifyForm','recoverForm1','recoverForm2']
    .forEach(function(id){ var f = $(id); if (f) f.reset(); });
}
function afterAuth(res, welcome, remember){
  resetAuthForms();
  setSession(res.token, res.user, remember);
  showView('home');
  toast(welcome);
  loadTools(); loadNotices(); loadMyTools();
}
window.addEventListener('hashchange', function(){
  var tab = AUTH_HASHES[window.location.hash];
  if (tab) {
    if (state.user) { showView('home'); loadTools(); return; }
    if ($('view-auth').classList.contains('hidden') || currentAuthTab !== tab)
      openAuth(tab);
  } else if (!$('view-auth').classList.contains('hidden')) {
    showView('home'); loadTools();
  }
});
/* GitHub-style signup wizard: Welcome -> Email -> Password ->
   Username (available check) -> Profile name -> Verify OTP. */
var signupStep = 0;
var signupUsernameState = ''; /* '', 'checking', 'ok', 'taken', 'unknown' */
var SIGNUP_TITLES = [
  ['Welcome to NullAll', "Let's begin the adventure"],
  ['Create a password', 'Step 2 of 4 — mazboot password rakho'],
  ['Choose a username', 'Step 3 of 4 — ye permanent hoga'],
  ['Your profile', 'Step 4 of 4 — log aap ko is naam se dhoonden ge']
];
function updateSignupStep(){
  Array.prototype.forEach.call(document.querySelectorAll('[data-signup-step]'), function(el){
    el.classList.toggle('hidden', Number(el.getAttribute('data-signup-step')) !== signupStep);
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-step-label]'), function(el){
    var n = Number(el.getAttribute('data-step-label'));
    el.classList.toggle('active', n === signupStep);
    el.classList.toggle('done', n < signupStep);
  });
  var fill = $('signupProgressFill');
  if (fill) fill.style.width = ((signupStep + 1) / 4 * 100) + '%';
  if (currentAuthTab === 'signup') {
    $('authTitle').textContent = SIGNUP_TITLES[signupStep][0];
    $('authSub').textContent = SIGNUP_TITLES[signupStep][1];
  }
  if (signupStep === 3) {
    $('signupSummary').innerHTML =
      '<div>' + icon('mail') + esc($('suEmail').value.trim()) + '</div>' +
      '<div>' + icon('person') + '@' + esc($('suUsername').value.trim().toLowerCase()) + '</div>';
  }
  var first = $(['suEmail','suPassword','suUsername','suProfile'][signupStep]);
  if (first && !$('view-auth').classList.contains('hidden')) {
    try { first.focus({preventScroll:true}); } catch(e){}
  }
}
function signupStepProblem(){
  if (signupStep === 0) {
    var email = $('suEmail').value.trim();
    if (!/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/.test(email) || email.length > 254)
      return 'Sahi email likho. OTP isi par aayega aur ye email locked rahega.';
  } else if (signupStep === 1) {
    if ($('suPassword').value.length < 12) return 'Password kam se kam 12 characters ka ho.';
    if ($('suPassword').value !== $('suPassword2').value) return 'Dono passwords match nahi karte.';
  } else if (signupStep === 2) {
    var un = $('suUsername').value.trim().toLowerCase();
    if (!validUsernameFormat(un) || un === OWNER_USERNAME)
      return 'Username 3-30 characters ka ho: letters, numbers, dot, underscore, hyphen.';
    if (isReservedName(un)) return 'Ye username reserved hai. OWNER/VIP walay naam nahi mil sakte.';
    if (signupUsernameState === 'taken') return 'Ye username pehle se liya hua hai. Koi aur chuno.';
    if (signupUsernameState === 'checking') return 'Username check ho raha hai, ek second ruko.';
  } else if (signupStep === 3) {
    var pn = $('suProfile').value.trim();
    if (pn.length < 2 || pn.length > 40) return 'Profile name 2-40 characters ka ho.';
    if (isReservedName(pn)) return 'Ye profile name reserved hai.';
  }
  return '';
}
function signupNext(){
  var problem = signupStepProblem();
  if (problem) { authError(problem); return; }
  authError('');
  if (signupStep < 3) { signupStep++; updateSignupStep(); }
}
function passwordStrength(pw){
  var score = 0;
  if (pw.length >= 12) score++;
  if (pw.length >= 16) score++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
  if (/[0-9]/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw)) score++;
  return score; /* 0-5 */
}
function validateSignup(username, profileName, email, password, password2){
  var un = username.trim().toLowerCase();
  if (!validUsernameFormat(un))
    return 'Username must be 3–30 characters using only letters, numbers, dot (.), underscore (_) or hyphen (-).';
  if (isReservedName(un))
    return 'That username is reserved. OWNER and VIP names cannot be registered.';
  var pn = profileName.trim().replace(/\s+/g, ' ');
  if (pn.length < 2 || pn.length > 40)
    return 'Profile name must be 2–40 characters — that is what people will see.';
  if (isReservedName(pn))
    return 'That profile name is reserved. OWNER and VIP names cannot be used.';
  if (!/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/.test(email.trim()) || email.trim().length > 254)
    return 'Please enter a valid recovery email. It will be locked to your account forever.';
  if (password.length < 12) return 'Password must be at least 12 characters.';
  if (password !== password2) return 'The two passwords do not match.';
  return '';
}

/* ---------------- Google Drive upload ----------------
   The file goes from the uploader's browser straight into the
   uploader's OWN Google Drive (limited drive.file scope).
   NullAll's backend only ever receives the fileId.            */
function driveTokenValid(){
  return !!state.driveToken && Date.now() < (state.driveTokenExpiresAt || 0);
}
function clearDriveToken(){
  state.driveToken = ''; state.driveTokenExpiresAt = 0; state.folderPromise = null;
  if (state.driveExpiryTimer) { clearTimeout(state.driveExpiryTimer); state.driveExpiryTimer = null; }
}
function driveFriendlyError(raw){
  var m = String(raw || '');
  if (/origin|idpiframe|redirect_uri|invalid_client|unauthorized_client/i.test(m))
    return 'Drive connect nahi ho saka: is website ka address Google permission mein allow nahi hai. Dobara try karo, phir bhi aaye to Owner ko batao.';
  if (/access_denied|user_cancel|popup_closed/i.test(m))
    return 'Aap ne Drive permission cancel kar di. Upload ke liye permission zaroori hai — Try Again dabao aur allow karo.';
  if (/popup/i.test(m))
    return 'Google popup block ho gaya. Browser mein is site ke popups allow karo, phir Try Again dabao.';
  return 'Drive connect nahi ho saka. Internet check karke Try Again dabao.';
}
function syncDriveUi(){
  var connected = driveTokenValid();
  var text = isOwnerUser() ? 'Owner Drive ready hai (NullAll-Owner folder). Aap ko apni Drive connect nahi karni — tool, naya version aur profile image seedha wahan save honge.'
    : state.driveConnecting ? 'Connecting to Google Drive… allow the Google popup.'
    : connected ? 'Your Google Drive is connected (limited drive.file permission). Tools save in your own Drive.'
    : (state.driveLastError || 'Google Drive is not connected.');
  Array.prototype.forEach.call(document.querySelectorAll('[data-connect-drive]'), function(b){
    if (isOwnerUser()) b.classList.add('hidden'); else b.classList.remove('hidden');
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-drive-dot]'), function(d){
    d.classList.toggle('on', connected);
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-drive-status]'), function(el){
    el.textContent = text;
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-connect-drive]'), function(b){
    b.disabled = !!state.driveConnecting;
    var label = state.driveConnecting ? 'Connecting…'
      : connected ? 'Drive Connected'
      : state.driveLastError ? 'Try Again — Connect Drive' : 'Connect Drive';
    var span = b.querySelector('[data-connect-label]');
    if (state.driveConnecting) {
      b.setAttribute('aria-busy','true'); b.classList.add('is-loading');
      if (span) span.innerHTML = spinnerHtml('Loading... Connecting');
      else b.innerHTML = spinnerHtml('Loading... Connecting');
    } else {
      b.removeAttribute('aria-busy'); b.classList.remove('is-loading');
      if (span) span.textContent = label; else b.textContent = label;
    }
    b.classList.toggle('is-connected', connected);
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-disconnect-drive]'), function(b){
    b.classList.toggle('hidden', !connected);
  });
}
function driveStatus(connected, text){
  if (!connected && text) state.driveLastError = text;
  if (connected) state.driveLastError = '';
  syncDriveUi();
}
function driveError(msg){
  var e = new Error(msg); e.drive = true; return e;
}
function waitForGoogle(timeoutMs){
  return new Promise(function(resolve, reject){
    var started = Date.now(), reloaded = false;
    (function check(){
      if (window.google && google.accounts && google.accounts.oauth2) { resolve(true); return; }
      if (Date.now() - started > (timeoutMs || 15000)) {
        reject(driveError('Google sign-in could not load. Check your internet, turn off any blocker for accounts.google.com, then tap Try Again.'));
        return;
      }
      if (!reloaded) {
        /* GSI page ke saath load nahi hota (CSP saaf, page fast) —
           pehli Drive zaroorat par yahin lazy load hota hai. */
        reloaded = true; window.__gsiFailed = false;
        var sc = document.createElement('script');
        sc.src = 'https://accounts.google.com/gsi/client';
        sc.async = true;
        sc.onerror = function(){ window.__gsiFailed = true; };
        document.head.appendChild(sc);
      }
      setTimeout(check, 250);
    })();
  });
}
function requestDriveToken(){
  if (driveTokenValid()) return Promise.resolve(state.driveToken);
  if (state.drivePromise) return state.drivePromise;
  if (!BACKEND_CONNECTED) return Promise.reject(driveError('The NullAll backend is not connected yet, so uploads cannot start right now.'));
  if (!DRIVE_READY) return Promise.reject(driveError('Google Drive upload is not configured yet. The site owner must add the Google OAuth Client ID first.'));
  state.driveConnecting = true; state.driveLastError = ''; syncDriveUi();
  function startTokenRequest(){
    return new Promise(function(resolve, reject){
      var settled = false;
      function fail(msg){ if (!settled) { settled = true; reject(driveError(msg)); } }
      var timer = setTimeout(function(){
        fail('Google Drive connection timed out. Agar Google popup khula hai to usay mukammal karo; popup nahi aaya to browser mein popups allow karke Try Again dabao.');
      }, 120000);
      var nonce = randomHex(16);
      var client;
      try {
        client = google.accounts.oauth2.initTokenClient({
          client_id: GOOGLE_CLIENT_ID,
          scope: 'https://www.googleapis.com/auth/drive.file',
          ux_mode: 'popup',
          state: nonce,
          callback: function(resp){
            clearTimeout(timer);
            if (settled) return;
            if (resp && resp.state && resp.state !== nonce) { fail('Drive connection check failed. Please tap Try Again.'); return; }
            if (resp && resp.access_token) {
              settled = true;
              state.driveToken = resp.access_token;
              var ttl = Number(resp.expires_in) || 3600;
              var lifeMs = Math.max(60, ttl - 90) * 1000;
              state.driveTokenExpiresAt = Date.now() + lifeMs;
              state.driveEverConnected = true; state.folderPromise = null;
              if (state.driveExpiryTimer) clearTimeout(state.driveExpiryTimer);
              state.driveExpiryTimer = setTimeout(function(){
                if (!driveTokenValid() && state.driveToken) {
                  clearDriveToken();
                  driveStatus(false, 'Drive session expired. Tap Connect Drive to reconnect — your account stays logged in.');
                  if (state.user) toast('Drive session expired. Tap Connect Drive to reconnect.');
                }
              }, lifeMs);
              resolve(resp.access_token);
            } else if (resp && resp.error) {
              if (window.console) console.error('NullAll Drive error:', resp.error, resp.error_description || '');
              fail(driveFriendlyError(resp.error + ' ' + (resp.error_description || '')));
            } else fail('Drive connection cancel ho gaya. Try Again dabao aur Google permission allow karo.');
          },
          error_callback: function(err){
            clearTimeout(timer);
            var type = err && err.type;
            if (window.console) console.error('NullAll Drive popup error:', type || err);
            if (type === 'popup_failed_to_open')
              fail('Google popup block ho gaya. Browser mein is site ke popups allow karo, phir Try Again dabao.');
            else if (type === 'popup_closed')
              fail('Google popup band kar diya gaya. Try Again dabao aur Google steps mukammal karo.');
            else fail(driveFriendlyError(type || ''));
          }
        });
      } catch(e) { clearTimeout(timer); fail('Google sign-in start nahi ho saka. Page refresh karke Try Again dabao.'); return; }
      try { client.requestAccessToken({prompt: state.driveEverConnected ? '' : 'consent'}); }
      catch(e) { clearTimeout(timer); fail('Google popup nahi khul saka. Popups allow karke Try Again dabao.'); }
    });
  }
  /* GSI ready ho to popup foran (user click ke andar) kholo — mobile
     par dair ho to browser popup block kar deta hai. */
  var startP = (window.google && google.accounts && google.accounts.oauth2)
    ? startTokenRequest()
    : waitForGoogle(15000).then(startTokenRequest);
  state.drivePromise = startP.then(function(tok){
    state.driveConnecting = false; state.drivePromise = null;
    driveStatus(true);
    toast('Google Drive connected. Your tools will save in your own Drive.');
    return tok;
  }).catch(function(err){
    state.driveConnecting = false; state.drivePromise = null;
    driveStatus(false, err.message);
    throw err;
  });
  return state.drivePromise;
}
function ensureDriveToken(){
  if (driveTokenValid()) return Promise.resolve(state.driveToken);
  if (state.driveToken) clearDriveToken();
  toast('First connect your Google Drive — a Google popup will open.');
  return requestDriveToken();
}
function fetchWithTimeout(url, options, ms){
  options = options || {};
  if (window.AbortController) {
    var ctl = new AbortController();
    options.signal = ctl.signal;
    setTimeout(function(){ try { ctl.abort(); } catch(e){} }, ms || 60000);
  }
  return fetch(url, options);
}
function driveFetch(url, options, attempt){
  options = options || {};
  options.headers = options.headers || {};
  options.headers['Authorization'] = 'Bearer ' + state.driveToken;
  attempt = attempt || 0;
  return fetchWithTimeout(url, options, 60000).then(function(r){
    if (r.status === 401) {
      clearDriveToken();
      driveStatus(false, 'Drive session expired. Reconnecting…');
      if (!options.__driveRetried) {
        options.__driveRetried = true;
        return requestDriveToken().then(function(){ return driveFetch(url, options, attempt); });
      }
      throw driveError('Drive session expired. Tap Connect Drive and try again.');
    }
    if (r.status === 403 && attempt === 0 && !options.__driveRetried) {
      /* permission may have been revoked; surface it, do not loop */
      driveStatus(false, 'Google Drive refused access (403). Your Drive may be full, or permission was removed. Reconnect Drive and try again.');
    }
    if ((r.status === 429 || r.status >= 500) && attempt < 2) {
      return new Promise(function(res){ setTimeout(res, 1000 * Math.pow(2, attempt)); })
        .then(function(){ return driveFetch(url, options, attempt + 1); });
    }
    return r;
  }).catch(function(err){
    if (attempt < 2) {
      return new Promise(function(res){ setTimeout(res, 1000 * Math.pow(2, attempt)); })
        .then(function(){ return driveFetch(url, options, attempt + 1); });
    }
    throw new Error('Network problem while talking to Google Drive. Check your connection and try again.');
  });
}
function findOrCreateUserFolder(username){
  if (state.folderPromise) return state.folderPromise;
  var safeName = String(username).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  var q = encodeURIComponent("name='" + safeName + "' and mimeType='application/vnd.google-apps.folder' and trashed=false");
  state.folderPromise = findOrCreateUserFolderInner(username, q)
    .catch(function(err){ state.folderPromise = null; throw err; });
  return state.folderPromise;
}
function findOrCreateUserFolderInner(username, q){
  return driveFetch('https://www.googleapis.com/drive/v3/files?q=' + q + '&spaces=drive&fields=files(id,name)')
    .then(function(r){ return r.json(); })
    .then(function(data){
      if (data.files && data.files.length) return data.files[0].id;
      return driveFetch('https://www.googleapis.com/drive/v3/files', {
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({name:username, mimeType:'application/vnd.google-apps.folder'})
      }).then(function(r){ return r.json(); }).then(function(folder){
        if (!folder.id) throw new Error('Could not create your folder in Drive.');
        return folder.id;
      });
    });
}
/* Backend ek single-use challenge deta hai (startUpload action);
   ye file ke Drive properties mein likha jata hai aur submit par
   backend DriveApp se verify karta hai — sirf asal uploader hi
   apni file submit kar sakta hai, jhoota size/naam reject hota. */
function getUploadProof(purpose){
  return api('startUpload', {purpose:purpose}).then(function(res){
    var proof = String(res.proof || '');
    if (!proof) throw new Error('Upload check start nahi ho saka. Dobara try karo.');
    return proof;
  });
}
function resumableUpload(file, folderId, onProgress, appProps, fileNameOverride){
  return driveFetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable', {
    method:'POST',
    headers:{
      'Content-Type':'application/json',
      'X-Upload-Content-Type': file.type || 'application/octet-stream',
      'X-Upload-Content-Length': String(file.size)
    },
    body:(function(){
      var meta = {name:fileNameOverride || file.name, parents:[folderId]};
      /* Upload ownership proof. NOTE: Drive "properties" (not
         appProperties) — appProperties are private to the app that
         set them, and the backend is a different app, so it could
         never read them. properties are readable by the backend
         check; the challenge is single-use and tied to the
         uploader's session, so reading it gains an attacker nothing. */
      if (appProps) meta.properties = appProps;
      return JSON.stringify(meta);
    })()
  }).then(function(r){
    if (r.status === 403) throw new Error('Google Drive refused the upload (403). Your Drive may be full or the permission was denied. Free some space or reconnect Drive, then try again.');
    var sessionUri = r.headers.get('Location');
    if (!sessionUri) throw new Error('Drive did not start the upload session.');
    return uploadViaSession(file, sessionUri, onProgress);
  }).then(function(created){
    if (!created || !created.id) throw new Error('Drive upload finished without a file code.');
    return created.id;
  });
}
/* Resumable session par 8 MB chunks: progress smooth, bari file
   (1 GB tak) bhi page hang nahi karti, network rukay to wahin se
   resume hota hai. Aam member ki apni Drive aur Owner ki backend
   Drive dono yahi istemal karte hain. */
function uploadViaSession(file, sessionUri, onProgress){
    var CHUNK = 8 * 1024 * 1024; /* multiple of 256 KB, as Drive requires */
    var offset = 0;
    function queryOffset(){
      return fetchWithTimeout(sessionUri, {
        method:'PUT',
        headers:{'Content-Range':'bytes */' + file.size}
      }, 60000).then(function(resp){
        if (resp.status === 200 || resp.status === 201) return resp.json();
        var range = resp.headers.get('Range') || '';
        var m = range.match(/bytes=0-(\d+)/);
        offset = m ? Number(m[1]) + 1 : 0;
        onProgress(Math.round(offset / file.size * 100));
        return null;
      });
    }
    function sendChunk(retries){
      retries = retries || 0;
      if (offset >= file.size) return queryOffset();
      var end = Math.min(offset + CHUNK, file.size);
      var slice = file.slice(offset, end);
      return fetchWithTimeout(sessionUri, {
        method:'PUT',
        headers:{'Content-Range':'bytes ' + offset + '-' + (end - 1) + '/' + file.size},
        body:slice
      }, 180000).then(function(resp){
        if (resp.status === 308) {           /* resume incomplete */
          var range = resp.headers.get('Range') || '';
          var m = range.match(/bytes=0-(\d+)/);
          offset = m ? Number(m[1]) + 1 : end;
          onProgress(Math.round(offset / file.size * 100));
          return sendChunk(0);
        }
        if (resp.status === 200 || resp.status === 201) {
          onProgress(100);
          return resp.json();
        }
        if (resp.status === 403) throw new Error('Google Drive refused the upload (403). Your Drive may be full. Free some space, then try again.');
        throw new Error('Drive responded ' + resp.status);
      }).catch(function(err){
        if (retries >= 3 || /403|Drive may be full/.test(err.message)) {
          throw new Error(/403|full/.test(err.message) ? err.message
            : 'Upload failed partway (' + err.message + '). Your progress was kept in the Drive session — please try again.');
        }
        return new Promise(function(res){ setTimeout(res, 1000 * Math.pow(2, retries)); })
          .then(queryOffset)
          .then(function(done){ return done || sendChunk(retries + 1); });
      });
    }
    if (file.size === 0) throw new Error('That file is empty.');
    return sendChunk();
}
/* Sirf Owner: backend Drive (NullAll-Owner folder) mein upload.
   Owner ko apni Drive connect nahi karni parti. Backend session
   banata hai, browser chunks seedha Google ko bhejta hai. Aam
   member ke liye ye rasta backend par band hai. */
function isOwnerUser(){ return !!(state.user && state.user.isOwner); }
function ownerUpload(file, purpose, onProgress, fileNameOverride){
  return api('ownerUploadStart', {purpose:purpose, fileName:fileNameOverride || file.name,
    fileSize:file.size, mimeType:file.type || 'application/octet-stream'})
  .then(function(res){
    var url = String(res.uploadUrl || '');
    var parsed = null;
    try { parsed = new URL(url); } catch(e){}
    if (!parsed || parsed.protocol !== 'https:' ||
        parsed.hostname !== 'www.googleapis.com' || !res.proof) {
      throw new Error('Owner upload start nahi ho saka. Dobara try karo.');
    }
    return uploadViaSession(file, url, onProgress || function(){})
      .then(function(created){
        if (!created || !created.id) throw new Error('Upload finished without a file code.');
        return {fileId:created.id, proof:res.proof, ownerDrive:true};
      });
  });
}
function driveFileMetadata(fileId){
  return driveFetch('https://www.googleapis.com/drive/v3/files/' +
    encodeURIComponent(fileId) + '?fields=id,name,mimeType,size')
    .then(function(r){ if (!r.ok) throw new Error('Drive image check nahi ho saka. Dobara try karo.'); return r.json(); })
    .then(function(meta){
      if (!meta || !meta.id) throw new Error('Drive image check nahi ho saka. Dobara try karo.');
      return meta;
    });
}
/* Real-image check: har kisam ki image — GIF (animated), WebP, PNG,
   JPG, BMP, AVIF, SVG, ICO. Magic bytes asal file se check hotay
   hain, executable (MZ/ELF/script) reject ho jata hai. SVG sirf
   <img> mein dikhta hai, us ka script nahi chalta. */
var PROFILE_IMAGE_TYPES = {
  'image/gif':['.gif'], 'image/webp':['.webp'], 'image/png':['.png'],
  'image/jpeg':['.jpg','.jpeg'], 'image/bmp':['.bmp'],
  'image/x-ms-bmp':['.bmp'], 'image/avif':['.avif'],
  'image/svg+xml':['.svg'], 'image/x-icon':['.ico'],
  'image/vnd.microsoft.icon':['.ico'],
  'image/tiff':['.tif','.tiff'],
  'image/heic':['.heic'], 'image/heif':['.heif','.heic']
};
function profileImageMime(file){
  var type = String(file.type || '').toLowerCase();
  if (PROFILE_IMAGE_TYPES[type]) return type;
  var name = String(file.name || '').toLowerCase();
  var byExt = {'.gif':'image/gif','.webp':'image/webp','.png':'image/png',
    '.jpg':'image/jpeg','.jpeg':'image/jpeg','.bmp':'image/bmp',
    '.avif':'image/avif','.svg':'image/svg+xml','.ico':'image/x-icon',
    '.tif':'image/tiff','.tiff':'image/tiff',
    '.heic':'image/heic','.heif':'image/heif'};
  for (var ext in byExt) if (name.slice(-ext.length) === ext) return byExt[ext];
  return '';
}
function validateProfileImageFile(file, limit, isOwner){
  return new Promise(function(resolve, reject){
    if (!file) { reject(new Error('Please choose a profile image first.')); return; }
    var mime = profileImageMime(file);
    var name = String(file.name || '').toLowerCase();
    var exts = PROFILE_IMAGE_TYPES[mime] || [];
    if (!mime || !exts.some(function(ext){ return name.slice(-ext.length) === ext; })) {
      reject(new Error('Profile image sirf asal image ho sakti hai: PNG, JPG, GIF, WebP, BMP, AVIF, SVG, ICO, TIFF ya HEIC/HEIF.'));
      return;
    }
    if (!file.size || file.size > limit) {
      reject(new Error(isOwner
        ? 'Owner profile image 10 MB se bari nahi ho sakti.'
        : 'Profile image 5 MB se bari nahi ho sakti.'));
      return;
    }
    file.slice(0, 1024).arrayBuffer().then(function(buf){
      var b = new Uint8Array(buf);
      function txt(a, z){ return String.fromCharCode.apply(null, Array.prototype.slice.call(b, a, z)); }
      var ok = false;
      if (mime === 'image/gif') ok = txt(0,6) === 'GIF87a' || txt(0,6) === 'GIF89a';
      else if (mime === 'image/png') ok = b[0]===0x89 && b[1]===0x50 && b[2]===0x4e && b[3]===0x47;
      else if (mime === 'image/jpeg') ok = b[0]===0xff && b[1]===0xd8 && b[2]===0xff;
      else if (mime === 'image/webp') ok = txt(0,4) === 'RIFF' && txt(8,12) === 'WEBP';
      else if (mime === 'image/bmp' || mime === 'image/x-ms-bmp') ok = txt(0,2) === 'BM';
      else if (mime === 'image/avif') ok = txt(4,8) === 'ftyp' && /^(avif|avis)/.test(txt(8,12));
      else if (mime === 'image/tiff')
        ok = (b[0]===0x49 && b[1]===0x49 && b[2]===0x2a && b[3]===0) ||
             (b[0]===0x4d && b[1]===0x4d && b[2]===0 && b[3]===0x2a);
      else if (mime === 'image/heic' || mime === 'image/heif')
        ok = txt(4,8) === 'ftyp' &&
          /^(heic|heix|hevc|hevx|heim|heis|hevm|hevs|mif1|mif2|msf1|heif)/.test(txt(8,12));
      else if (mime === 'image/x-icon' || mime === 'image/vnd.microsoft.icon')
        ok = b[0]===0 && b[1]===0 && b[2]===1 && b[3]===0;
      else if (mime === 'image/svg+xml') {
        var head = txt(0, Math.min(b.length, 1024)).replace(/^\uFEFF/, '').trim().toLowerCase();
        ok = (head.indexOf('<svg') === 0 || head.indexOf('<?xml') === 0) && head.indexOf('<svg') !== -1;
      }
      if (!ok) reject(new Error('Ye asal image file nahi lagti. Asal PNG, JPG, GIF, WebP, BMP, AVIF, SVG, ICO, TIFF ya HEIC/HEIF image upload karo.'));
      else resolve(mime);
    }).catch(function(){ reject(new Error('Image check nahi ho saka. Dobara try karo.')); });
  });
}
/* Static image ko upload se pehle 512x512 WebP mein compress karo
   taake bari image kisi ka page slow/hang na kare. Animated GIF aur
   SVG ko haath nahi lagta (animation kharab na ho). */
function svgLooksDangerous(text){
  /* Entity-encoded hamlay bhi pakro: &#106;avascript:, &Tab; waghera
     pehle decode, phir check. Unquoted attributes bhi cover hain. */
  var decoded = String(text || '')
    .replace(/&#x([0-9a-fA-F]+);?/g, function(m, h){
      return String.fromCharCode(parseInt(h, 16)); })
    .replace(/&#(\d+);?/g, function(m, d){
      return String.fromCharCode(parseInt(d, 10)); })
    .replace(/&Tab;/gi, '\t').replace(/&NewLine;/gi, '\n')
    .replace(/&colon;/gi, ':');
  var flat = decoded.replace(/[\u0000-\u0020]+/g, '');
  if (/<script[\s>]/i.test(decoded)) return true;
  if (/<foreignObject[\s>]/i.test(decoded)) return true;
  if (/\son\w+\s*=/i.test(decoded)) return true;
  if (/(href|xlink:href|src|action|formaction)\s*=\s*["']?\s*(javascript|vbscript|data\s*:\s*text\/html)/i.test(decoded)) return true;
  if (/javascript:/i.test(flat) && /(href|src|url\()/i.test(flat)) return true;
  return false;
}
function sanitizeSvgFile(file){
  /* SVG ke andar script/event handler/javascript: link mile to
     upload REJECT — chupke se saaf karke aage nahi bhejte.
     Display bhi sirf <img> se hota hai, inline kabhi nahi. */
  return file.text().then(function(text){
    if (svgLooksDangerous(text)) {
      throw new Error('Ye SVG reject ho gayi: is ke andar script, event handler ya javascript: link hai. Saaf SVG (bina script ke), PNG ya JPG upload karo.');
    }
    var clean = text
      .replace(/<script[\s\S]*?<\/script\s*>/gi, '')
      .replace(/<foreignObject[\s\S]*?<\/foreignObject\s*>/gi, '')
      .replace(/<(iframe|object|embed|form|input|button|link|meta|base)[^>]*>/gi, '')
      .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/(href|xlink:href)\s*=\s*("javascript:[^"]*"|'javascript:[^']*')/gi, '$1="#"')
      .replace(/url\(\s*['"]?\s*javascript:[^)]*\)/gi, 'none');
    if (!/<svg[\s>]/i.test(clean)) return null;
    return new File([clean], 'profile-image.svg',
      {type:'image/svg+xml', lastModified:Date.now()});
  }).catch(function(err){
    if (err && /reject ho gayi/.test(err.message || '')) throw err;
    return null;
  });
}
function optimizeProfileImage(file, mime){
  if (mime === 'image/svg+xml') return sanitizeSvgFile(file);
  if (mime === 'image/gif' ||
      mime === 'image/x-icon' || mime === 'image/vnd.microsoft.icon') {
    return Promise.resolve(file);
  }
  /* TIFF/HEIC/HEIF browser seedha nahi dikha sakta — canvas se
     WebP convert lazmi hai; convert na ho to null (saaf message). */
  var mustConvert = (mime === 'image/tiff' || mime === 'image/heic' ||
                     mime === 'image/heif');
  function draw(img, w, h){
    var side = Math.min(w, h), out = Math.min(512, side);
    var canvas = document.createElement('canvas');
    canvas.width = out; canvas.height = out;
    var cx = canvas.getContext('2d');
    cx.drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, out, out);
    return new Promise(function(resolve){
      function done(blob, type, ext){
        if (!blob) { resolve(mustConvert ? null : file); return; }
        if (!mustConvert && blob.size >= file.size && side <= 512) { resolve(file); return; }
        resolve(new File([blob], 'profile-image' + ext,
          {type:type, lastModified:Date.now()}));
      }
      if (canvas.toBlob) {
        canvas.toBlob(function(blob){
          if (blob && blob.type === 'image/webp') done(blob, 'image/webp', '.webp');
          else canvas.toBlob(function(j){ done(j, 'image/jpeg', '.jpg'); }, 'image/jpeg', 0.85);
        }, 'image/webp', 0.85);
      } else resolve(file);
    });
  }
  if (window.createImageBitmap) {
    return createImageBitmap(file).then(function(bmp){
      var p = draw(bmp, bmp.width, bmp.height);
      if (bmp.close) bmp.close();
      return p;
    }).catch(function(){ return mustConvert ? null : file; });
  }
  return new Promise(function(resolve){
    var url = URL.createObjectURL(file), img = new Image();
    img.onload = function(){
      draw(img, img.naturalWidth, img.naturalHeight).then(function(f){
        URL.revokeObjectURL(url); resolve(f);
      });
    };
    img.onerror = function(){ URL.revokeObjectURL(url); resolve(mustConvert ? null : file); };
    img.src = url;
  });
}
/* Profile image upload: profile page aur Settings dono yahi flow. */
function uploadProfileImage(file, btn, after){
  var limit = state.user && state.user.isOwner ? 10 * 1024 * 1024 : 5 * 1024 * 1024;
  var original = btn ? btn.innerHTML : '';
  var quickOk = file && profileImageMime(file) && file.size && file.size <= limit;
  var tokenP = (quickOk && !isOwnerUser()) ? ensureDriveToken() : Promise.resolve(''); /* popup click ke andar khulay; Owner ko Drive connect nahi karna */
  tokenP.catch(function(){});
  return validateProfileImageFile(file, limit, state.user && state.user.isOwner)
    .then(function(mime){
      /* Animated GIF bohat bara ho to page hang karta hai — saaf
         message ke saath roko, animation compress nahi karte. */
      var gifLimit = state.user && state.user.isOwner ? 4 * 1024 * 1024 : 2 * 1024 * 1024;
      if (mime === 'image/gif' && file.size > gifLimit) {
        throw new Error('Ye animated GIF bohat bara hai (' + fmtSize(file.size) +
          '). Smooth page ke liye GIF maximum ' + fmtSize(gifLimit) +
          ' rakho — chhota GIF upload karo, animation waisi ki waisi chalegi.');
      }
      if (btn) setBtnLoading(btn, true, 'Loading... Image optimize ho rahi hai');
      return optimizeProfileImage(file, mime).then(function(optimized){
        if (!optimized) {
          throw new Error(mime === 'image/svg+xml'
            ? 'Ye SVG sahi nahi lagi ya is mein script tha jo saaf nahi ho saka. Saaf SVG, PNG ya JPG upload karo.'
            : 'Is browser mein ye image format (TIFF/HEIC) convert nahi ho saka. ' +
              'Image ko pehle JPG, PNG ya WebP bana kar upload karo — hang nahi hoga, bas format badalna hai.');
        }
        if (optimized !== file) {
          toast('Image optimize ho gayi: ' + fmtSize(file.size) + ' → ' +
            fmtSize(optimized.size) + ' (512×512). Page fast rahega.');
          file = optimized;
          mime = profileImageMime(file) || mime;
        }
        return mime;
      });
    })
    .then(function(mime){
      if (btn) setBtnLoading(btn, true, 'Loading... Uploading image');
      if (isOwnerUser()) {
        return ownerUpload(file, 'image', function(p){
          if (btn) btn.innerHTML = spinnerHtml('Loading... Uploading image ' + p + '%');
        }).then(function(up){
          return api('setProfileImage', {
            fileId: up.fileId, fileName: file.name, fileSize: file.size,
            mimeType: mime, proof: up.proof, ownerDrive: true
          });
        });
      }
      return tokenP
        .then(function(){ return findOrCreateUserFolder(state.user.username); })
        .then(function(folderId){
          return getUploadProof('image').then(function(proof){
            return resumableUpload(file, folderId, function(){}, {nullallProof: proof})
              .then(function(fileId){ return {fileId:fileId, proof:proof}; });
          });
        })
        .then(function(up){ return makeFileAnyoneReader(up.fileId).then(function(){ return up; }); })
        .then(function(up){ return driveFileMetadata(up.fileId).then(function(meta){
          return {meta: meta, proof: up.proof};
        }); })
        .then(function(bundle){
          return api('setProfileImage', {
            fileId: bundle.meta.id, fileName: bundle.meta.name || file.name,
            fileSize: Number(bundle.meta.size || file.size),
            mimeType: PROFILE_IMAGE_TYPES[String(bundle.meta.mimeType || '').toLowerCase()]
              ? bundle.meta.mimeType : mime,
            proof: bundle.proof
          });
        });
    }).then(function(res){
      if (res.user) state.user = res.user;
      renderHeader();
      toast('Profile image uploaded.');
      if (after) after();
    }).then(function(){ if (btn) setBtnLoading(btn, false); })
    .catch(function(err){
      if (btn) setBtnLoading(btn, false);
      toast(err.message);
    });
}
function removeProfileImage(after, btn){
  var imgUrl = state.user ? safeProfileImageUrl(state.user.profileImageUrl) : '';
  var fileId = '';
  try { fileId = imgUrl ? (new URL(imgUrl).searchParams.get('id') || '') : ''; } catch(e){}
  return runBusy('removeProfileImage', btn, 'Loading...', function(){ return api('removeProfileImage', {}); }).then(function(res){
    if (res.user) state.user = res.user;
    renderHeader();
    if (isOwnerUser()) {
      toast('Profile image removed from NullAll and the Owner Drive folder. Your text logo is back.');
    } else if (fileId && state.driveToken) {
      driveFetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(fileId),
        {method:'DELETE'}).catch(function(){});
      toast('Profile image removed from NullAll and your Drive. Your text logo is back.');
    } else {
      toast('Profile image removed from NullAll. To fully delete it, also delete the image file from your own Google Drive.');
    }
    if (after) after();
  }).catch(function(err){ toast(err.message); });
}
function makeFileAnyoneReader(fileId){
  return driveFetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(fileId) + '/permissions', {
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({role:'reader', type:'anyone'})
  }).then(function(r){
    if (!r.ok) throw new Error('The file uploaded, but its sharing permission could not be set.');
    return fileId;
  });
}
function setProgress(pct, label){
  $('uploadProgress').classList.remove('hidden');
  $('progressFill').style.width = pct + '%';
  $('progressPct').textContent = pct + '%';
  if (label) $('progressLabel').textContent = label;
}

/* ---------------- settings (GitHub style) ---------------- */
var settingsSection = 'profile';
function openSettings(section){
  if (!requireLogin('open settings')) return;
  if (section) settingsSection = section;
  showView('settings');
  renderSettings();
}
function renderSettings(){
  var u = state.user;
  if (!u) return;
  var sections = [
    ['profile','person','Public profile'], ['account','key','Account'],
    ['appearance','appearance','Appearance'], ['notifications','bell','Notifications'],
    ['security','shield','Security'], ['drive','drive','Google Drive']
  ];
  var nav = sections.map(function(x){
    return '<button type="button" class="settings-nav-item' +
      (settingsSection === x[0] ? ' active' : '') + '" data-settings="' + x[0] + '">' +
      icon(x[1]) + x[2] + '</button>';
  }).join('');
  var body = '';
  if (settingsSection === 'profile') {
    body = '<h2>Public profile</h2>' +
      '<div class="settings-profile-grid"><form id="settingsProfileForm">' +
      '<div class="field"><label for="setProfileName">Profile name</label>' +
      '<input type="text" id="setProfileName" maxlength="40" value="' + esc(u.profileName) + '"' +
      (u.isOwner ? ' disabled' : '') + '>' +
      '<div class="hint">' + (u.isOwner
        ? 'Your profile name OWNER is permanent.'
        : 'People see and search this name. Your username @' + esc(u.username) + ' never changes.') +
      '</div></div>' +
      '<div class="field"><label for="setBio">Bio</label>' +
      '<textarea id="setBio" maxlength="160" rows="3" placeholder="Tell people about yourself">' +
      esc(u.bio || '') + '</textarea><div class="hint">Maximum 160 characters.</div></div>' +
      '<div class="field"><label for="setProfileReadme">' + icon('book') + ' Profile README</label>' +
      '<div class="readme-tabs" role="tablist" aria-label="Profile README editor">' +
      '<button type="button" class="readme-tab active" id="setPrWriteTab" role="tab" aria-selected="true">Write</button>' +
      '<button type="button" class="readme-tab" id="setPrPreviewTab" role="tab" aria-selected="false">Preview</button></div>' +
      '<textarea id="setProfileReadme" maxlength="20000" rows="10" placeholder="# Hi, main ek security researcher hoon">' +
      esc(u.profileReadme || '') + '</textarea>' +
      '<div class="readme-preview readme-body hidden" id="setProfileReadmePreview" aria-live="polite"></div>' +
      '<div class="hint">GitHub profile README ki tarhan profile par sab se upar dikhti hai. Maximum 20000 characters, markdown chalta hai.</div></div>' +
      '<button class="btn btn-red" type="submit">Update profile</button></form>' +
      '<div class="settings-avatar-box"><label>Profile picture</label>' +
      profileAvatar(u, 'lg') +
      '<form id="settingsImageForm"><div class="field">' +
      '<input type="file" id="settingsImageFile" accept="image/*,.heic,.heif,.tif,.tiff">' +
      '<div class="hint">Har kisam ki image: GIF (animated), WebP, PNG, JPG, BMP, AVIF, SVG, ICO. Maximum ' +
      (u.isOwner ? '10' : '5') + ' MB. Saved in your own Drive.</div></div>' +
      '<button class="btn btn-outline" type="submit" id="settingsImageSubmit">' + icon('upload') + 'Upload picture</button>' +
      (safeProfileImageUrl(u.profileImageUrl)
        ? ' <button class="btn btn-outline" type="button" id="settingsRemoveImage">' + icon('x') + 'Remove</button>' : '') +
      '</form></div></div>';
  } else if (settingsSection === 'account') {
    body = '<h2>Account</h2>' +
      '<div class="field"><label for="setUsername">Username</label>' +
      '<input type="text" id="setUsername" value="' + esc(u.username) + '" disabled>' +
      '<div class="hint">' + icon('lock') + ' Permanent — username kabhi change nahi hota.</div></div>' +
      '<div class="field"><label for="setEmail">Email</label>' +
      '<input type="text" id="setEmail" value="' + esc(u.emailHint || 'Locked email') + '" disabled>' +
      '<div class="hint">' + icon('mail') + ' Ye email account ke saath locked hai. OTP sirf isi par aata hai, kabhi change nahi hota, public nahi dikhta.</div></div>' +
      '<div class="kv"><span>Account type</span><b>' +
      (u.isOwner ? 'OWNER' : u.isVip ? 'VIP' : 'Member') + '</b></div>' +
      (u.isVip && u.vipExpiresAt
        ? '<div class="kv"><span>VIP until</span><b>' + esc(fmtDate(u.vipExpiresAt)) + '</b></div>' : '') +
      '<div class="kv"><span>Followers</span><b>' + num(u.followers) + '</b></div>';
  } else if (settingsSection === 'appearance') {
    var t = currentTheme();
    body = '<h2>Appearance</h2><p class="section-sub">Choose how NullAll looks.</p>' +
      '<label class="theme-choice' + (t === 'light' ? ' selected' : '') + '">' +
      '<input type="radio" name="themeChoice" value="light"' + (t === 'light' ? ' checked' : '') + '>' +
      icon('sun') + '<span><b>Light</b><span>GitHub light theme</span></span></label>' +
      '<label class="theme-choice' + (t === 'dark' ? ' selected' : '') + '">' +
      '<input type="radio" name="themeChoice" value="dark"' + (t === 'dark' ? ' checked' : '') + '>' +
      icon('moon') + '<span><b>Dark</b><span>GitHub dark theme</span></span></label>';
  } else if (settingsSection === 'notifications') {
    body = '<h2>Notifications</h2>' +
      '<label class="check-row"><input type="checkbox" id="setNotifyWatch"' +
      (u.notifyWatch === false ? '' : ' checked') + '>' +
      '<span><b>Watch notices</b><span>Tool ke naye version par notice mile jab aap ne usay watch kiya ho.</span></span></label>' +
      '<button class="btn btn-red" type="button" id="saveNotifyBtn">Save</button> ' +
      '<button class="btn btn-outline" type="button" id="openNoticesBtn">' + icon('bell') + 'Open notices</button>';
  } else if (settingsSection === 'security') {
    body = '<h2>Security</h2><h3 class="gh-h3">Change password</h3>' +
      '<form id="changePasswordForm" style="max-width:440px">' +
      '<div class="field"><label for="curPassword">Current password</label>' +
      '<input type="password" id="curPassword" maxlength="128" autocomplete="current-password"></div>' +
      '<div class="field"><label for="newPassword">New password</label>' +
      '<input type="password" id="newPassword" maxlength="128" autocomplete="new-password">' +
      '<div class="hint">Kam se kam 12 characters.</div></div>' +
      '<div class="field"><label for="newPassword2">Confirm new password</label>' +
      '<input type="password" id="newPassword2" maxlength="128" autocomplete="new-password"></div>' +
      '<button class="btn btn-red" type="submit" id="changePasswordBtn">Update password</button></form>' +
      '<h3 class="gh-h3">Sessions</h3>' +
      '<p class="section-sub">Password change karne par doosri devices ki sessions band ho jati hain. ' +
      '4 ghalat login attempts par account 30 minutes lock ho jata hai.</p>' +
      '<button class="btn btn-outline" type="button" id="settingsSignOut">' + icon('signout') + 'Sign out</button>';
  } else if (settingsSection === 'drive') {
    body = '<h2>Google Drive</h2>' +
      '<p class="section-sub">Tools aur profile picture aap ki apni Drive mein save hotay hain. ' +
      'Sirf limited <b>drive.file</b> permission use hoti hai — NullAll aap ki baaki files nahi dekh sakta.</p>' +
      '<div class="drive-status"><span class="drive-dot" data-drive-dot></span>' +
      '<span data-drive-status style="flex:1">Google Drive is not connected.</span></div>' +
      '<button class="btn btn-red" type="button" data-connect-drive>' + icon('drive') +
      '<span data-connect-label>Connect Drive</span></button> ' +
      '<button class="btn btn-outline hidden" type="button" data-disconnect-drive id="disconnectDriveBtn">' +
      icon('x') + 'Disconnect</button>';
  }
  $('settingsWrap').innerHTML =
    '<div class="settings-layout"><aside class="settings-sidebar">' +
    '<div class="settings-user">' + profileAvatar(u, 'md') +
    '<div><b>' + esc(u.profileName) + '</b>' + memberBadge(u) +
    '<span>@' + esc(u.username) + '</span></div></div>' +
    '<nav aria-label="Settings">' + nav + '</nav></aside>' +
    '<div class="settings-main">' + body + '</div></div>';
  Array.prototype.forEach.call(document.querySelectorAll('[data-settings]'), function(b){
    b.addEventListener('click', function(){ settingsSection = b.getAttribute('data-settings'); renderSettings(); });
  });
  var pf = $('settingsProfileForm');
  if (pf) pf.addEventListener('submit', function(e){
    e.preventDefault();
    var name = u.isOwner ? 'OWNER' : $('setProfileName').value.trim().replace(/\s+/g, ' ');
    if (!u.isOwner && (name.length < 2 || name.length > 40)) { toast('Profile name must be 2–40 characters.'); return; }
    if (!u.isOwner && isReservedName(name)) { toast('That profile name is reserved.'); return; }
    runBusy('settingsProfile', e.target.querySelector('button[type="submit"]'), 'Loading...', function(){
      return api('updateProfile', {profileName:name, bio:$('setBio').value.trim(),
        profileReadme:$('setProfileReadme').value});
    }).then(function(res){
      if (res.user) state.user = res.user;
      renderHeader(); renderSettings(); loadTools();
      toast('Profile updated.');
    }).catch(function(err){ toast(err.message); });
  });
  if ($('setProfileReadme'))
    bindReadmeTabs($('setProfileReadme'), $('setProfileReadmePreview'),
      $('setPrWriteTab'), $('setPrPreviewTab'));
  var imf = $('settingsImageForm');
  if (imf) imf.addEventListener('submit', function(e){
    e.preventDefault();
    uploadProfileImage($('settingsImageFile').files[0], $('settingsImageSubmit'), renderSettings);
  });
  var rmi = $('settingsRemoveImage');
  if (rmi) rmi.addEventListener('click', function(){ removeProfileImage(renderSettings, rmi); });
  Array.prototype.forEach.call(document.querySelectorAll('input[name="themeChoice"]'), function(r){
    r.addEventListener('change', function(){ applyTheme(r.value); renderSettings(); });
  });
  var sn = $('saveNotifyBtn');
  if (sn) sn.addEventListener('click', function(){
    runBusy('settingsNotify', sn, 'Loading...', function(){
      return api('updateProfile', {profileName:u.profileName, notifyWatch:$('setNotifyWatch').checked});
    }).then(function(res){
        if (res.user) state.user = res.user;
        toast('Notification setting saved.');
      }).catch(function(err){ toast(err.message); });
  });
  var on = $('openNoticesBtn');
  if (on) on.addEventListener('click', openNotices);
  var cpf = $('changePasswordForm');
  if (cpf) cpf.addEventListener('submit', function(e){
    e.preventDefault();
    var cur = $('curPassword').value, next = $('newPassword').value, next2 = $('newPassword2').value;
    if (!cur) { toast('Current password likho.'); return; }
    if (next.length < 12) { toast('New password kam se kam 12 characters ka ho.'); return; }
    if (next !== next2) { toast('Dono naye passwords match nahi karte.'); return; }
    runBusy('changePassword', $('changePasswordBtn'), 'Loading...', function(){
      return api('changePassword', {currentPassword:cur, newPassword:next});
    }).then(function(res){
      cpf.reset();
      toast(res.message || 'Password change ho gaya hai.');
    }).catch(function(err){ toast(err.message); });
  });
  var so = $('settingsSignOut');
  if (so) so.addEventListener('click', doLogout);
  var dd = $('disconnectDriveBtn');
  if (dd) dd.addEventListener('click', function(){
    var tok = state.driveToken;
    clearDriveToken();
    if (tok && window.google && google.accounts && google.accounts.oauth2 && google.accounts.oauth2.revoke) {
      try { google.accounts.oauth2.revoke(tok, function(){}); } catch(e){}
    }
    driveStatus(false, 'Google Drive disconnected.');
    renderSettings();
    toast('Google Drive disconnected.');
  });
  syncDriveUi();
}

/* ---------------- owner panel ---------------- */
function loadAdmin(){
  if (!state.user || !state.user.isOwner) {
    $('adminWrap').innerHTML = '<div class="empty"><h3>Owner only</h3><p>Only the Owner account can open this panel.</p></div>';
    return;
  }
  $('adminWrap').innerHTML = skeletonRows(3);
  $('adminWrap').setAttribute('aria-busy','true');
  api('adminList', {}).then(function(res){
    var tools = res.tools || [], reports = res.reports || [], members = res.members || [];
    var pending = tools.filter(function(t){ return t.status !== 'approved'; });
    function row(t){
      return '<tr><td><b>' + esc(t.title) + '</b><br><span style="color:var(--muted)">' +
        esc(t.category) + ' · ' + fmtSize(t.fileSize) + ' · ' + fmtDate(t.createdAt) + '</span></td>' +
        '<td>' + esc(t.profileName) + memberBadge(t) + '<br><span style="color:var(--muted)">@' + esc(t.username) + '</span></td>' +
        '<td><span class="stars">' + icon('star') + ' ' + num(t.stars) + '</span><br>' +
        num(t.openIssues) + ' open issues · ' + num(t.views) + ' views · ' +
        num(t.downloads) + ' downloads</td>' +
        '<td>' + (t.status === 'approved'
          ? '<span class="badge badge-approved">Approved</span>' + (t.ownerBadge ? ' <span class="badge badge-approved">' + icon('check') + 'Owner Approved</span>' : '')
          : '<span class="badge badge-pending">Pending</span>' +
            (t.isVip ? ' <span class="badge badge-vip">' + icon('star', true) + 'VIP Priority</span>' : '')) + '</td>' +
        '<td><div class="acts">' +
        '<button class="btn btn-outline btn-sm" type="button" data-open-tool="' + esc(t.id) + '">Read Issues</button>' +
        (t.status !== 'approved'
          ? '<button class="btn btn-red btn-sm" type="button" data-admin-approve="' + esc(t.id) + '">Approve</button>' : '') +
        (!t.ownerBadge
          ? '<button class="btn btn-outline btn-sm" type="button" data-admin-badge="' + esc(t.id) + '">Approve + Owner Badge</button>' : '') +
        '<button class="btn btn-danger btn-sm" type="button" data-admin-remove="' + esc(t.id) + '">Remove</button>' +
        '</div></td></tr>';
    }
    $('adminWrap').removeAttribute('aria-busy');
    $('adminWrap').innerHTML =
      '<div id="adminStatsBox"><div class="loading">Loading platform stats…</div></div>' +
      '<div class="admin-broadcast"><h3>Announcement to all members</h3>' +
      '<form id="broadcastForm"><div class="field"><label for="bcText">Message (max 300 characters, din mein max 5)</label>' +
      '<textarea id="bcText" maxlength="300" placeholder="Sab members ko notice jayega…"></textarea></div>' +
      '<button class="btn btn-red" type="submit">Send announcement</button></form></div>' +
      '<h3 style="font-size:20px;margin-bottom:12px">Waiting for your decision (' + pending.length + ')</h3>' +
      (pending.length
        ? '<div class="table-wrap"><table class="admin-table"><thead><tr><th>Tool</th><th>Uploader</th><th>Stars / Issues</th><th>Status</th><th>Decision</th></tr></thead><tbody>' +
          pending.map(row).join('') + '</tbody></table></div>'
        : '<div class="empty" style="margin-bottom:24px"><h3>Nothing waiting</h3><p>Every submitted tool has been decided.</p></div>') +
      '<h3 style="font-size:20px;margin:30px 0 12px">All tools (' + tools.length + ')</h3>' +
      '<div class="table-wrap"><table class="admin-table"><thead><tr><th>Tool</th><th>Uploader</th><th>Stars / Issues</th><th>Status</th><th>Decision</th></tr></thead><tbody>' +
      tools.map(row).join('') + '</tbody></table></div>' +
      '<h3 style="font-size:20px;margin:30px 0 6px">Members &amp; VIP (' + members.length + ')</h3>' +
      '<p style="color:var(--muted);margin-bottom:12px">VIP is $10/month for 30 days. Activate or renew only after payment is confirmed. Only you can do this — VIP members get features, never Owner powers.</p>' +
      (members.length
        ? '<div class="table-wrap"><table class="admin-table"><thead><tr><th>Member</th><th>Tools</th><th>Status</th><th>VIP</th></tr></thead><tbody>' +
          members.map(function(m){
            return '<tr><td><b>' + esc(m.profileName) + '</b>' + memberBadge(m) +
              '<br><span style="color:var(--muted)">@' + esc(m.username) + '</span></td>' +
              '<td>' + num(m.toolsCount) + ' tools</td>' +
              '<td>' + (m.suspended ? '<span class="badge badge-suspended">Suspended</span>' +
                (m.suspendReason ? '<br><span style="color:var(--muted)">' + esc(m.suspendReason) + '</span>' : '') + '<br>' : '') +
              (m.isOwner ? '<span class="badge badge-owner">' + icon('shield') + 'OWNER</span>'
                : m.isVip ? '<span class="badge badge-vip">' + icon('star', true) + 'VIP</span><br><span style="color:var(--muted)">until ' + esc(fmtDate(m.vipExpiresAt)) + '</span>'
                : m.vipExpired ? '<span style="color:var(--muted)">VIP expired</span>'
                : '<span style="color:var(--muted)">Member</span>') + '</td>' +
              '<td><div class="acts">' + (m.isOwner
                ? '<span style="color:var(--muted)">Owner — above VIP</span>'
                : m.isVip
                  ? '<button class="btn btn-red btn-sm" type="button" data-admin-vip="' + esc(m.username) + '" data-vip="1">Renew +30 days</button>' +
                    '<button class="btn btn-outline btn-sm" type="button" data-admin-vip="' + esc(m.username) + '" data-vip="0">Remove VIP</button>'
                  : '<button class="btn btn-red btn-sm" type="button" data-admin-vip="' + esc(m.username) + '" data-vip="1">Activate VIP ($10 / 30 days)</button>') +
              (!m.isOwner
                ? (m.suspended
                  ? '<button class="btn btn-outline btn-sm" type="button" data-admin-unsuspend="' + esc(m.username) + '">Unsuspend</button>'
                  : '<button class="btn btn-danger btn-sm" type="button" data-admin-suspend="' + esc(m.username) + '">Suspend</button>')
                : '') +
              '</div></td></tr>';
          }).join('') + '</tbody></table></div>'
        : '<div class="empty"><h3>No members yet</h3><p>Verified members will appear here.</p></div>') +
      '<h3 style="font-size:20px;margin:30px 0 12px">Reports (' + reports.length + ')</h3>' +
      (reports.length ? reports.map(function(r){
        return '<div class="review"><div class="r-head">' + profileAvatar(r, 'sm') +
          '<div><b>' + esc(r.toolTitle || r.toolId) + '</b><br>' +
          '<span style="color:var(--muted)">Reported by ' + esc(r.profileName || '') + ' @' + esc(r.username) +
          ' · ' + fmtDate(r.createdAt) + '</span></div></div><p>' + esc(r.reason) + '</p></div>';
            }).join('') : '<div class="empty"><h3>No reports</h3><p>Members have not reported any tool.</p></div>') +
      '<h3 style="font-size:20px;margin:30px 0 12px">Recent logs</h3><div id="adminLogsBox"><div class="loading">Loading logs…</div></div>';
    var bcForm = $('broadcastForm');
    if (bcForm) bcForm.addEventListener('submit', function(e){
      e.preventDefault();
      var text = $('bcText').value.trim();
      if (!text) { toast('Announcement likho pehle.'); return; }
      runBusy('broadcast', e.target.querySelector('button[type="submit"]'), 'Loading...', function(){
        return api('adminBroadcast', {text:text});
      }).then(function(res){ toast(res.message || 'Announcement bhej diya gaya hai.'); bcForm.reset(); })
        .catch(function(err){ toast(err.message); });
    });
    api('adminStats', {}).then(function(res){
      var st = res.stats || {}, box = $('adminStatsBox'); if (!box) return;
      var cells = [['Members',st.members],['Verified',st.verified],['VIP active',st.vipActive],
        ['Suspended',st.suspended],['Signups today',st.signupsToday],['Tools',st.toolsTotal],
        ['Approved',st.toolsApproved],['Pending',st.toolsPending],['Removed',st.toolsRemoved],
        ['New tools today',st.newToolsToday],['Downloads',st.downloadsTotal],['Views',st.viewsTotal],
        ['Stars',st.stars],['Likes',st.likes],['Open issues',st.issuesOpen],
        ['Releases',st.releases],['Open reports',st.reportsOpen],['Reviews',st.reviews]];
      box.innerHTML = '<div class="admin-stats-grid">' + cells.map(function(c){
        return '<div class="admin-stat"><span>' + esc(c[0]) + '</span><b>' + num(c[1]) + '</b></div>';
      }).join('') + '</div>';
    }).catch(function(){ var b=$('adminStatsBox'); if (b) b.innerHTML=''; });
    api('adminLogs', {}).then(function(res){
      var box = $('adminLogsBox'); if (!box) return;
      var logs = res.logs || [];
      box.innerHTML = logs.length
        ? '<div class="admin-logs">' + logs.map(function(l){
            return '<div class="admin-log-row"><span class="admin-log-time">' + esc(fmtDate(l.time)) + '</span>' +
              '<b>' + esc(l.action) + '</b><span>@' + esc(l.username || '') + '</span>' +
              '<span class="admin-log-detail">' + esc(l.detail || '') + '</span></div>';
          }).join('') + '</div>'
        : '<div class="empty"><h3>No logs yet</h3></div>';
    }).catch(function(){ var b=$('adminLogsBox'); if (b) b.innerHTML=''; });
  }).catch(function(err){
    $('adminWrap').removeAttribute('aria-busy');
    $('adminWrap').innerHTML = errorBox('Could not load the panel', err, 'data-retry="admin"');
  });
}

/* ---------------- global click routing ---------------- */
document.addEventListener('click', function(e){
  if (!e.target.closest('#userMenu') && !e.target.closest('#avatarBtn')) closeUserMenu();
  var retryBtn = e.target.closest('[data-retry],[data-retry-tool],[data-retry-profile]');
  if (retryBtn) {
    if (retryBtn.getAttribute('data-retry-tool')) openTool(retryBtn.getAttribute('data-retry-tool'));
    else if (retryBtn.getAttribute('data-retry-profile')) openProfile(retryBtn.getAttribute('data-retry-profile'));
    else if (retryBtn.getAttribute('data-retry') === 'admin') loadAdmin();
    else if (retryBtn.getAttribute('data-retry') === 'notices') openNotices();
    else loadTools();
    return;
  }
  var connBtn = e.target.closest('[data-connect-drive]');
  if (connBtn) {
    closeUserMenu();
    if (!requireLogin('connect Drive and upload tools')) return;
    if (driveTokenValid()) { toast('Google Drive is already connected.'); return; }
    requestDriveToken().catch(function(err){ toast(err.message); });
    return;
  }
  var dash = e.target.closest('[data-dash]');
  if (dash) {
    var dact = dash.getAttribute('data-dash');
    if (dact === 'profile' && state.user) openProfile(state.user.username, state.user.profileName, state.user.isOwner);
    if (dact === 'settings') openSettings();
    if (dact === 'notices') openNotices();
    return;
  }
  var openSet = e.target.closest('[data-open-settings]');
  if (openSet) { openSettings(openSet.getAttribute('data-open-settings') || 'profile'); return; }
  var nav = e.target.closest('[data-nav]');
  if (nav) {
    var dest = nav.getAttribute('data-nav');
    if (dest === 'upload' && !requireLogin('upload tools')) return;
    if (dest === 'settings') { openSettings(); return; }
    if (dest === 'admin') { showView('admin'); loadAdmin(); return; }
    showView(dest);
    if (dest === 'home') loadTools();
    return;
  }
  var sc = e.target.closest('[data-scroll]');
  if (sc) {
    var target = $(String(sc.getAttribute('data-scroll') || '').replace(/^#/, ''));
    Array.prototype.forEach.call(document.querySelectorAll('.repo-tab,.profile-tab'), function(x){ x.classList.remove('active'); });
    sc.classList.add('active');
    if (target) target.scrollIntoView({behavior:'smooth', block:'start'});
    return;
  }
  var close = e.target.closest('[data-close]');
  if (close) { $(close.getAttribute('data-close')).classList.add('hidden'); return; }
  if (e.target.classList && e.target.classList.contains('modal-back'))
    e.target.classList.add('hidden');

  var el;
  if ((el = e.target.closest('[data-open-tool]'))) {
    Array.prototype.forEach.call(document.querySelectorAll('.modal-back:not(.hidden)'),
      function(m){ m.classList.add('hidden'); });
    openTool(el.getAttribute('data-open-tool')); return;
  }
  if ((el = e.target.closest('[data-open-profile]'))) {
    openProfile(el.getAttribute('data-open-profile'),
                el.getAttribute('data-profile-name'),
                el.getAttribute('data-is-owner') === '1');
    return;
  }
  if ((el = e.target.closest('[data-download]'))) { doDownload(el.getAttribute('data-download'), el); return; }
  if ((el = e.target.closest('[data-share]'))) { doShare(el.getAttribute('data-share'), el); return; }
  if ((el = e.target.closest('[data-like]'))) { doLike(el.getAttribute('data-like'), el); return; }
  if ((el = e.target.closest('[data-star]'))) { doStar(el.getAttribute('data-star'), el); return; }
  if ((el = e.target.closest('[data-watch]'))) { doWatch(el.getAttribute('data-watch'), el); return; }
  if ((el = e.target.closest('[data-file-download]'))) {
    doDownloadToolFile(el.getAttribute('data-file-download'), el); return;
  }
  if ((el = e.target.closest('[data-release-download]'))) {
    doReleaseDownload(el.getAttribute('data-release-download'), el); return;
  }
  if ((el = e.target.closest('[data-issue-status]'))) {
    if (!requireLogin('manage issues')) return;
    runBusy('issueStatus:'+el.getAttribute('data-issue-status'), el, 'Loading...', function(){
      return api('setIssueStatus', {issueId:el.getAttribute('data-issue-status'),
        status:el.getAttribute('data-status')});
    }).then(function(res){
        toast(res.status === 'closed' ? 'Issue closed.' : 'Issue reopened.');
        if (state.detail) openTool(state.detail.id, true);
      }).catch(function(err){ toast(err.message); });
    return;
  }
  if ((el = e.target.closest('[data-follow]'))) { doFollow(el.getAttribute('data-follow'), el); return; }
  if ((el = e.target.closest('[data-report]'))) {
    if (!requireLogin('report tools')) return;
    state.reportToolId = el.getAttribute('data-report');
    $('reportModal').classList.remove('hidden');
    return;
  }
  if ((el = e.target.closest('[data-admin-approve]'))) {
    runBusy('adminApprove:'+el.getAttribute('data-admin-approve'), el, 'Loading...', function(){
      return api('adminApprove', {toolId:el.getAttribute('data-admin-approve'), badge:false});
    }).then(function(){ toast('Tool approved and now public.'); loadAdmin(); loadTools(); })
      .catch(function(err){ toast(err.message); });
    return;
  }
  if ((el = e.target.closest('[data-admin-badge]'))) {
    runBusy('adminBadge:'+el.getAttribute('data-admin-badge'), el, 'Loading...', function(){
      return api('adminApprove', {toolId:el.getAttribute('data-admin-badge'), badge:true});
    }).then(function(){ toast('Tool approved with the Owner badge.'); loadAdmin(); loadTools(); })
      .catch(function(err){ toast(err.message); });
    return;
  }
  if ((el = e.target.closest('[data-admin-vip]'))) {
    var makeVip = el.getAttribute('data-vip') === '1';
    runBusy('adminVip:'+el.getAttribute('data-admin-vip'), el, 'Loading...', function(){
      return api('adminSetVip', {username:el.getAttribute('data-admin-vip'), vip:makeVip});
    }).then(function(res){ toast(res.message || (makeVip ? 'VIP active for 30 days.' : 'VIP removed.')); loadAdmin(); loadTools(); })
      .catch(function(err){ toast(err.message); });
    return;
  }
  if ((el = e.target.closest('[data-edit-tool]'))) {
    var ef = $('editToolForm');
    if (ef) { ef.classList.toggle('hidden'); if (!ef.classList.contains('hidden')) ef.scrollIntoView({behavior:'smooth', block:'start'}); }
    return;
  }
  if ((el = e.target.closest('[data-edit-cancel]'))) {
    var ef2 = $('editToolForm'); if (ef2) ef2.classList.add('hidden');
    return;
  }
  if ((el = e.target.closest('[data-delete-own]'))) {
    if (el.getAttribute('data-confirm') !== '1') {
      el.setAttribute('data-confirm', '1');
      el.textContent = 'Tap again to delete';
      setTimeout(function(){ el.removeAttribute('data-confirm'); el.textContent = 'Delete tool'; }, 3500);
      return;
    }
    runBusy('deleteOwn:'+el.getAttribute('data-delete-own'), el, 'Loading...', function(){
      return api('deleteOwnTool', {toolId:el.getAttribute('data-delete-own')});
    }).then(function(res){
      toast(res.message || 'Tool hata diya gaya hai.');
      showView('home'); loadTools();
    }).catch(function(err){ toast(err.message); });
    return;
  }
  if ((el = e.target.closest('[data-admin-suspend]'))) {
    if (el.getAttribute('data-confirm') !== '1') {
      el.setAttribute('data-confirm', '1');
      el.textContent = 'Tap again to suspend';
      setTimeout(function(){ el.removeAttribute('data-confirm'); el.textContent = 'Suspend'; }, 3500);
      return;
    }
    runBusy('adminSuspend:'+el.getAttribute('data-admin-suspend'), el, 'Loading...', function(){
      return api('adminSuspend', {username:el.getAttribute('data-admin-suspend'), reason:'Owner ke faisle par'});
    }).then(function(res){ toast(res.message || 'Member suspend ho gaya hai.'); loadAdmin(); })
      .catch(function(err){ toast(err.message); });
    return;
  }
  if ((el = e.target.closest('[data-admin-unsuspend]'))) {
    runBusy('adminUnsuspend:'+el.getAttribute('data-admin-unsuspend'), el, 'Loading...', function(){
      return api('adminUnsuspend', {username:el.getAttribute('data-admin-unsuspend')});
    }).then(function(res){ toast(res.message || 'Suspension hata di gayi hai.'); loadAdmin(); })
      .catch(function(err){ toast(err.message); });
    return;
  }
  if ((el = e.target.closest('[data-admin-remove]'))) {
    if (el.getAttribute('data-confirm') !== '1') {
      el.setAttribute('data-confirm', '1');
      el.textContent = 'Tap again to remove';
      setTimeout(function(){ el.removeAttribute('data-confirm'); el.textContent = 'Remove'; }, 3500);
      return;
    }
    runBusy('adminRemove:'+el.getAttribute('data-admin-remove'), el, 'Loading...', function(){
      return api('adminRemove', {toolId:el.getAttribute('data-admin-remove')});
    }).then(function(){ toast('Tool removed from NullAll.'); loadAdmin(); loadTools(); })
      .catch(function(err){ toast(err.message); });
    return;
  }
});

/* ---------------- forms & controls ---------------- */
$('searchForm').addEventListener('submit', function(e){
  e.preventDefault();
  state.query = $('searchInput').value.trim();
  if ($('view-home').classList.contains('hidden')) showView('home');
  loadTools();
});
var searchTimer = null;
function queueSearch(value){
  state.query = String(value || '').trim();
  if (state.query && $('view-home').classList.contains('hidden')) showView('home');
  clearTimeout(searchTimer);
  setSearchLoading(true);
  searchTimer = setTimeout(loadTools, 350); /* debounce: fast, hang nahi */
}
$('searchInput').addEventListener('input', function(){
  var hero = $('heroSearchInput');
  if (hero && hero.value !== $('searchInput').value) hero.value = $('searchInput').value;
  queueSearch($('searchInput').value);
});
var heroSearchForm = $('heroSearchForm');
if (heroSearchForm) {
  heroSearchForm.addEventListener('submit', function(e){
    e.preventDefault();
    $('searchInput').value = $('heroSearchInput').value;
    state.query = $('heroSearchInput').value.trim();
    loadTools();
    var sec = $('toolsSection');
    if (sec) sec.scrollIntoView({behavior:'smooth', block:'start'});
  });
  $('heroSearchInput').addEventListener('input', function(){
    $('searchInput').value = $('heroSearchInput').value;
    queueSearch($('heroSearchInput').value);
  });
}
$('footerLogin').addEventListener('click', function(){
  if (state.user) openProfile(state.user.username, state.user.profileName, state.user.isOwner);
  else openAuth('login');
});
$('forgotPasswordLink').addEventListener('click', function(){ switchAuthTab('recover'); });
$('authSwitchBtn').addEventListener('click', function(){
  switchAuthTab(currentAuthTab === 'login' ? 'signup' : 'login');
});
$('suProfile').addEventListener('input', function(){
  var v = $('suProfile').value.trim();
  $('logoPreview').innerHTML = v
    ? '<div class="hint" style="margin-bottom:6px">Your logo will look like this:</div>' + joinLogo(v)
    : '';
});
Array.prototype.forEach.call(document.querySelectorAll('[data-signup-next]'), function(b){
  b.addEventListener('click', signupNext);
});
Array.prototype.forEach.call(document.querySelectorAll('[data-signup-back]'), function(b){
  b.addEventListener('click', function(){
    authError('');
    if (signupStep > 0) { signupStep--; updateSignupStep(); }
  });
});
$('suPassword').addEventListener('input', function(){
  var pw = $('suPassword').value, score = passwordStrength(pw);
  var fill = $('passwordStrengthFill'), text = $('passwordStrengthText');
  fill.style.width = (score / 5 * 100) + '%';
  fill.className = score <= 2 ? 'weak' : score <= 3 ? 'good' : 'strong';
  text.textContent = !pw ? 'Kam se kam 12 characters. Letters, numbers aur symbols milao to password mazboot hoga.'
    : pw.length < 12 ? 'Abhi ' + pw.length + ' characters hain — kam se kam 12 chahiye.'
    : score <= 2 ? 'Password kamzor hai. Numbers aur symbols milao.'
    : score <= 3 ? 'Password theek hai. Aur lamba karo to aur mazboot hoga.'
    : 'Password mazboot hai.';
});
var usernameCheckTimer = null;
$('suUsername').addEventListener('input', function(){
  var un = $('suUsername').value.trim().toLowerCase();
  var msg = $('usernameCheckMsg');
  signupUsernameState = '';
  clearTimeout(usernameCheckTimer);
  if (!un) { msg.textContent = 'Once created, your username is permanent — never changed, never given to anyone else.'; return; }
  if (!validUsernameFormat(un) || un === OWNER_USERNAME) {
    msg.innerHTML = icon('x') + ' Username 3-30 characters: letters, numbers, dot, underscore, hyphen.';
    msg.className = 'hint check-bad'; return;
  }
  if (isReservedName(un)) {
    msg.innerHTML = icon('x') + ' Ye username reserved hai.';
    msg.className = 'hint check-bad'; signupUsernameState = 'taken'; return;
  }
  signupUsernameState = 'checking';
  msg.innerHTML = '<span class="btn-spinner" aria-hidden="true"></span> Username check ho raha hai… Loading...';
  msg.className = 'hint';
  usernameCheckTimer = setTimeout(function(){
    api('checkUsername', {username:un}).then(function(res){
      if ($('suUsername').value.trim().toLowerCase() !== un) return;
      if (res.available) {
        signupUsernameState = 'ok';
        msg.innerHTML = icon('check') + ' @' + esc(un) + ' available hai.';
        msg.className = 'hint check-ok';
      } else {
        signupUsernameState = 'taken';
        msg.innerHTML = icon('x') + ' @' + esc(un) + ' pehle se liya hua hai.';
        msg.className = 'hint check-bad';
      }
    }).catch(function(){
      if ($('suUsername').value.trim().toLowerCase() !== un) return;
      signupUsernameState = 'unknown';
      msg.textContent = 'Username check nahi ho saka — account banate waqt final check hoga.';
      msg.className = 'hint';
    });
  }, 500);
});
function showVerifyPane(username, emailHint){
  state.verifyUsername = username;
  switchAuthTab('verify');
  $('vfCode').value = '';
  $('verifySentMsg').textContent =
    'A 20-character OTP (mixed letters and numbers) has been sent to the email locked to @' +
    username + (emailHint ? ' (' + emailHint + ')' : '') +
    '. Enter it below to verify your email and open your account. The OTP is never sent to any other address.';
}
$('loginForm').addEventListener('submit', function(e){
  e.preventDefault(); authError('');
  runBusy('login', e.target.querySelector('button[type="submit"]'), 'Loading... Signing in', function(){
    return api('login', {username:$('liUsername').value.trim().toLowerCase(), password:$('liPassword').value});
  }).then(function(res){
      if (res.needsVerification) { $('liPassword').value = ''; showVerifyPane(res.username, res.emailHint); return; }
      var rem = $('liRemember');
      afterAuth(res, 'Welcome back, ' + res.user.profileName + '.', !rem || rem.checked);
    })
    .catch(function(err){ authError(err.message); });
});
/* Device fingerprint: signals are hashed in the browser and only
   the SHA-256 hash is sent. Raw device data never leaves the
   browser. This stops casual duplicate accounts on one device;
   it cannot stop a VPN or a second phone. */
function deviceFingerprintHash(){
  var signals = [
    navigator.userAgent || '', navigator.language || '',
    (navigator.languages || []).join(','),
    screen.width + 'x' + screen.height + 'x' + (screen.colorDepth || ''),
    Intl.DateTimeFormat().resolvedOptions().timeZone || '',
    navigator.hardwareConcurrency || '', navigator.platform || '',
    navigator.maxTouchPoints || ''
  ];
  try {
    var canvas = document.createElement('canvas');
    var ctx = canvas.getContext('2d');
    ctx.textBaseline = 'top';
    ctx.font = '14px Arial';
    ctx.fillStyle = '#b3001b';
    ctx.fillText('NullAll-device-check', 2, 2);
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillText('NullAll-device-check', 4, 4);
    signals.push(canvas.toDataURL());
  } catch(e) {}
  var text = signals.join('|');
  if (window.crypto && crypto.subtle && crypto.subtle.digest) {
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
      .then(function(buf){
        return Array.prototype.map.call(new Uint8Array(buf), function(b){
          return (b < 16 ? '0' : '') + b.toString(16);
        }).join('');
      });
  }
  /* Fallback hash if SubtleCrypto is unavailable (still 64 hex). */
  var out = '';
  for (var round = 0; round < 8; round++) {
    var h = 2166136261;
    var str = text + '#' + round;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    out += ('00000000' + (h >>> 0).toString(16)).slice(-8);
  }
  return Promise.resolve(out);
}
$('signupForm').addEventListener('submit', function(e){
  e.preventDefault(); authError('');
  if (signupStep < 3) { signupNext(); return; }
  var problem0 = signupStepProblem();
  if (problem0) { authError(problem0); return; }
  var username = $('suUsername').value, profileName = $('suProfile').value,
      email = $('suEmail').value, pw = $('suPassword').value, pw2 = $('suPassword2').value;
  var problem = validateSignup(username, profileName, email, pw, pw2);
  if (problem) { authError(problem); return; }
  runBusy('signup', $('signupSubmitBtn'), 'Loading... Creating account', function(){
    return deviceFingerprintHash().then(function(deviceHash){
      return api('signup', {username:username.trim().toLowerCase(), profileName:profileName.trim().replace(/\s+/g, ' '),
                   email:email.trim(), password:pw, deviceHash:deviceHash});
    });
  }).then(function(res){
      $('signupForm').reset();
      signupStep = 0; updateSignupStep();
      showVerifyPane(res.username || username.trim().toLowerCase(), res.emailHint);
      toast('Account created. Now enter the 20-character OTP sent to your email.');
    })
    .catch(function(err){ authError(err.message); });
});
$('verifyForm').addEventListener('submit', function(e){
  e.preventDefault(); authError('');
  var code = $('vfCode').value.trim();
  if (!OTP_RE.test(code)) {
    authError('The OTP is exactly 20 characters — mixed letters and numbers. Check the email and type or paste the full OTP.');
    return;
  }
  runBusy('verifyEmail', e.target.querySelector('button[type="submit"]'), 'Loading... Verifying', function(){
    return api('verifyEmail', {username:state.verifyUsername, code:code});
  }).then(function(res){
      afterAuth(res, 'Email verified. Welcome to NullAll, ' + res.user.profileName +
        '. Your username @' + res.user.username + ' is permanent and your email is locked to this account.');
    })
    .catch(function(err){ authError(err.message); });
});
var otpCooldownUntil = 0;
function startCooldown(btn, seconds, label){
  otpCooldownUntil = Date.now() + seconds * 1000;
  if (!btn) return;
  btn.disabled = true;
  var left = seconds;
  btn.textContent = label + ' (' + left + 's)';
  var iv = setInterval(function(){
    left--;
    if (left <= 0) { clearInterval(iv); btn.disabled = false; btn.textContent = label; }
    else btn.textContent = label + ' (' + left + 's)';
  }, 1000);
}
$('resendOtpBtn').addEventListener('click', function(){
  authError('');
  if (Date.now() < otpCooldownUntil) { toast('Please wait before asking for another OTP.'); return; }
  runBusy('resendOtp', $('resendOtpBtn'), 'Loading... Sending OTP', function(){
    return api('resendOtp', {username:state.verifyUsername});
  }).then(function(){
      startCooldown($('resendOtpBtn'), 60, 'Send OTP Again');
      toast('A new 20-character OTP has been sent to your locked email.');
    })
    .catch(function(err){ authError(err.message); });
});
$('recoverForm1').addEventListener('submit', function(e){
  e.preventDefault(); authError('');
  var username = $('rcUsername').value.trim().toLowerCase();
  if (!username) { authError('Please enter your username.'); return; }
  if (Date.now() < otpCooldownUntil) { authError('Please wait 60 seconds before asking for another OTP.'); return; }
  runBusy('recoverRequest', e.target.querySelector('button[type="submit"]'), 'Loading... Sending OTP', function(){
    return api('recoverRequest', {username:username});
  }).then(function(res){
    otpCooldownUntil = Date.now() + 60000;
    state.recoverUsername = username;
    $('recoverForm1').classList.add('hidden');
    $('recoverForm2').classList.remove('hidden');
    $('recoverSentMsg').textContent = 'If that account exists, a 20-character OTP (mixed letters and numbers) has been sent to the email locked to it when the account was created. It is never sent to any other address.';
  }).catch(function(err){ authError(err.message); });
});
$('recoverForm2').addEventListener('submit', function(e){
  e.preventDefault(); authError('');
  var code = $('rcCode').value.trim(), pw = $('rcPassword').value;
  if (!OTP_RE.test(code)) {
    authError('The recovery OTP is exactly 20 characters — mixed letters and numbers. Check the email and type or paste the full OTP.');
    return;
  }
  if (pw.length < 12) { authError('New password must be at least 12 characters.'); return; }
  runBusy('recoverReset', e.target.querySelector('button[type="submit"]'), 'Loading...', function(){
    return api('recoverReset', {username:state.recoverUsername, code:code, newPassword:pw});
  }).then(function(){
      $('recoverForm1').reset(); $('recoverForm2').reset();
      $('recoverForm2').classList.add('hidden');
      $('recoverForm1').classList.remove('hidden');
      switchAuthTab('login');
      toast('Password changed. Log in with your new password.');
    })
    .catch(function(err){ authError(err.message); });
});
$('reportForm').addEventListener('submit', function(e){
  e.preventDefault();
  var reason = $('reportReason').value +
    ($('reportDetail').value.trim() ? ' — ' + $('reportDetail').value.trim() : '');
  runBusy('report:'+state.reportToolId, e.target.querySelector('button[type="submit"]'), 'Loading...', function(){
    return api('report', {toolId:state.reportToolId, reason:reason});
  }).then(function(){
    $('reportModal').classList.add('hidden');
    $('reportDetail').value = '';
    toast('Report sent to the Owner. Thank you for keeping NullAll clean.');
  }).catch(function(err){ toast(err.message); });
});
$('copyShareBtn').addEventListener('click', function(){
  var input = $('shareText');
  input.select();
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(input.value)
      .then(function(){ toast('Share link copied.'); })
      .catch(function(){ toast('Select the link and copy it manually.'); });
  } else toast('Select the link and copy it manually.');
});

/* ---------------- multi-file upload (GitHub style) ----------------
   Ek saath 10,000 files tak, folder drag & drop structure ke saath,
   kul 1 GB. Pehli file se tool create hota hai (createTool), baaki
   ek ek karke addToolFile se judti hain. Ek fail ho to baaki nahi
   rukti; fail wali par Retry hai. List capped render hoti hai
   (pehli 200 + count) taake 10,000 files par page hang na ho. */
var MAX_UPLOAD_FILES = 10000;
var UPLOAD_LIST_CAP = 200;
var uploadItems = [];       /* {id,file,path,status,progress,error} */
var uploadItemSeq = 0;
var uploadShowLimit = UPLOAD_LIST_CAP;
var uploadToolId = '';      /* createTool ke baad set; retry isi par */
var uploadMeta = null;      /* createTool ke fields, retry ke liye */
var uploadRunning = false;

function sanitizeUploadPath(rawPath, fallbackName){
  var parts = String(rawPath || fallbackName || 'file')
    .replace(/\\/g, '/').split('/');
  var clean = [];
  parts.forEach(function(part){
    part = part.replace(/[\u0000-\u001f\u007f]/g, '').trim();
    if (!part || part === '.' || part === '..') return;
    clean.push(part);
  });
  return clean.join('/') || 'file';
}
function uploadTotalSize(){
  return uploadItems.reduce(function(sum, it){ return sum + it.file.size; }, 0);
}
function syncUploadDropZoneText(){
  var input = $('upFile');
  if (!input) return;
  var zone = input.closest ? input.closest('.dropzone') : null;
  var text = zone ? zone.querySelector('.dropzone-text') : null;
  if (!text) return;
  zone.classList.toggle('has-file', uploadItems.length > 0);
  text.innerHTML = uploadItems.length
    ? icon('check') + '<span>' + uploadItems.length + ' file(s) ready</span><small>' +
      esc(fmtSize(uploadTotalSize())) + ' / 1 GB — aur drop karo ya click karke aur chuno.</small>'
    : icon('upload') + '<span>' + esc(dropZoneLabel(input)) + '</span>' +
      '<small>' + esc(dropZoneSub(input)) + '</small>';
}
function addUploadFiles(entries){
  /* entries: [{file, path}] */
  var added = 0, skippedEmpty = 0, overLimit = 0;
  entries.forEach(function(en){
    if (!en || !en.file) return;
    if (!en.file.size) { skippedEmpty++; return; }
    if (uploadItems.length >= MAX_UPLOAD_FILES) { overLimit++; return; }
    uploadItems.push({
      id: ++uploadItemSeq, file: en.file,
      path: sanitizeUploadPath(en.path, en.file.name),
      status: 'queued', progress: 0, error: ''
    });
    added++;
  });
  if (overLimit) {
    toast('Limit poori ho gayi: ek tool mein zyada se zyada 10,000 files. ' +
      overLimit + ' file(s) add nahi huin.');
    var errBox = $('uploadError');
    if (errBox) errBox.innerHTML = '<div class="form-error">Ek tool mein zyada se zyada <b>10,000 files</b> ho sakti hain. ' +
      overLimit + ' extra file(s) add nahi huin — pehle kuch files remove karo, phir add karo.</div>';
  }
  if (skippedEmpty)
    toast(skippedEmpty + ' khaali (0 byte) file(s) skip ho gayin.');
  if (added && uploadTotalSize() > MAX_FILE)
    toast('Kul size 1 GB se zyada ho gaya hai (' + fmtSize(uploadTotalSize()) +
      '). Upload se pehle kuch files remove karo.');
  renderUploadFileList();
  syncUploadDropZoneText();
  return added;
}
function uploadStatusLabel(it){
  if (it.status === 'done') return 'Done';
  if (it.status === 'uploading') return 'Uploading ' + it.progress + '%';
  if (it.status === 'failed') return 'Failed';
  return 'Queued';
}
function renderUploadFileList(){
  var box = $('uploadFileList');
  if (!box) return;
  if (!uploadItems.length) { box.innerHTML = ''; return; }
  var total = uploadTotalSize();
  var shown = uploadItems.slice(0, uploadShowLimit);
  var html = '<div class="upload-list-head"><b>' + uploadItems.length +
    (uploadItems.length === 1 ? ' file' : ' files') + '</b><span>' +
    fmtSize(total) + ' / 1 GB total</span>' +
    (total > MAX_FILE ? '<span class="upload-over">1 GB se zyada — kuch files remove karo</span>' : '') +
    '<button class="btn btn-outline btn-sm" type="button" id="uploadClearAll">Remove all</button></div>' +
    '<ul class="upload-list">';
  shown.forEach(function(it){
    html += '<li class="upload-row" id="upRow-' + it.id + '">' +
      '<span class="upload-row-name" title="' + esc(it.path) + '">' + esc(it.path) + '</span>' +
      '<span class="upload-row-size">' + fmtSize(it.file.size) + '</span>' +
      '<span class="upload-row-status status-' + it.status + '">' +
        esc(it.status === 'failed' && it.error ? it.error : uploadStatusLabel(it)) + '</span>' +
      '<span class="upload-row-bar"><span style="width:' +
        (it.status === 'done' ? 100 : it.progress) + '%"></span></span>' +
      (it.status === 'failed'
        ? '<button class="btn btn-outline btn-sm" type="button" data-upload-retry="' + it.id + '">Retry</button>' : '') +
      (it.status === 'uploading'
        ? '' : '<button class="btn btn-outline btn-sm" type="button" data-upload-remove="' + it.id +
          '" aria-label="Remove ' + esc(it.path) + '">Remove</button>') +
      '</li>';
  });
  html += '</ul>';
  if (uploadItems.length > shown.length) {
    html += '<p class="hint">Pehli ' + shown.length + ' files dikhai ja rahi hain — kul ' +
      uploadItems.length + ' files hain (page fast rakhne ke liye list capped hai). ' +
      '<button class="auth-link" type="button" id="uploadShowMore">Aur dikhao</button></p>';
  }
  box.innerHTML = html;
  var clearBtn = $('uploadClearAll');
  if (clearBtn) clearBtn.addEventListener('click', function(){
    if (uploadRunning) { toast('Upload chal raha hai — pehle usay mukammal honay do.'); return; }
    uploadItems = []; uploadToolId = ''; uploadMeta = null;
    uploadShowLimit = UPLOAD_LIST_CAP;
    renderUploadFileList(); syncUploadHint();
  });
  var moreBtn = $('uploadShowMore');
  if (moreBtn) moreBtn.addEventListener('click', function(){
    uploadShowLimit += 500; renderUploadFileList();
  });
  Array.prototype.forEach.call(box.querySelectorAll('[data-upload-remove]'), function(b){
    b.addEventListener('click', function(){
      var id = Number(b.getAttribute('data-upload-remove'));
      uploadItems = uploadItems.filter(function(it){ return it.id !== id; });
      renderUploadFileList(); syncUploadHint();
    });
  });
  Array.prototype.forEach.call(box.querySelectorAll('[data-upload-retry]'), function(b){
    b.addEventListener('click', function(){
      var id = Number(b.getAttribute('data-upload-retry'));
      var it = uploadItems.filter(function(x){ return x.id === id; })[0];
      if (it) { it.status = 'queued'; it.error = ''; it.progress = 0; }
      renderUploadFileList();
      runUploadQueue();
    });
  });
}
function syncUploadHint(){
  var hint = $('fileHint');
  if (!hint) return;
  hint.textContent = uploadItems.length
    ? uploadItems.length + ' file(s) ready — kul ' + fmtSize(uploadTotalSize()) +
      ' / 1 GB. Aur files ya folder bhi drop kar sakte ho (limit 10,000).'
    : 'Drag & drop files or a whole folder here, or click to choose files. Everything goes straight from your browser into your own Google Drive.';
}
function updateUploadRow(it){
  var row = $('upRow-' + it.id);
  if (!row) return;
  var bar = row.querySelector('.upload-row-bar span');
  if (bar) bar.style.width = (it.status === 'done' ? 100 : it.progress) + '%';
  var st = row.querySelector('.upload-row-status');
  if (st) {
    st.className = 'upload-row-status status-' + it.status;
    st.textContent = it.status === 'failed' && it.error ? it.error : uploadStatusLabel(it);
  }
}
function overallUploadProgress(){
  var total = uploadTotalSize();
  if (!total) return 0;
  var doneBytes = uploadItems.reduce(function(sum, it){
    if (it.status === 'done') return sum + it.file.size;
    if (it.status === 'uploading') return sum + it.file.size * it.progress / 100;
    return sum;
  }, 0);
  return Math.min(100, Math.round(doneBytes / total * 100));
}
/* Ek file Drive mein bhejo (Owner: backend Drive, member: apni
   Drive + proof), phir backend mein register karo. Pehli kamyab
   file createTool se tool banati hai, baaki addToolFile se. */
function uploadOneItem(it, folderId){
  it.status = 'uploading'; it.progress = 0; it.error = '';
  updateUploadRow(it);
  var onProgress = function(p){
    it.progress = p;
    updateUploadRow(it);
    setProgress(overallUploadProgress(),
      'Uploading ' + it.path + ' — ' + p + '%');
  };
  var driveP;
  if (isOwnerUser()) {
    driveP = ownerUpload(it.file, 'tool', onProgress, it.path)
      .then(function(up){
        return {fileId:up.fileId, proof:up.proof, ownerDrive:true};
      });
  } else {
    driveP = getUploadProof('tool').then(function(proof){
      return resumableUpload(it.file, folderId, onProgress,
        {nullallProof: proof}, it.path)
        .then(function(fileId){ return {fileId:fileId, proof:proof}; });
    }).then(function(up){
      return makeFileAnyoneReader(up.fileId).then(function(){ return up; });
    });
  }
  return driveP.then(function(up){
    if (!uploadToolId) {
      var meta = uploadMeta || {};
      return api('createTool', {
        title:meta.title, category:meta.category,
        description:meta.description, readme:meta.readme,
        addReadme:meta.addReadme, topics:meta.topics,
        language:meta.language, license:meta.license,
        version:meta.version, visibility:meta.visibility,
        fileId:up.fileId, fileName:it.path, fileSize:it.file.size,
        proof:up.proof, ownerDrive:!!up.ownerDrive
      }).then(function(res){
        uploadToolId = String(res.toolId || (res.tool && res.tool.id) || res.id || '');
        if (!uploadToolId && uploadItems.length > 1)
          throw new Error('Tool ban gaya lekin backend ne tool code nahi diya, is liye baaki files add nahi ho sakin. Owner ko batao.');
      });
    }
    return api('addToolFile', {
      toolId:uploadToolId, fileId:up.fileId, fileName:it.path,
      fileSize:it.file.size, proof:up.proof, ownerDrive:!!up.ownerDrive
    });
  }).then(function(){
    it.status = 'done'; it.progress = 100;
    updateUploadRow(it);
    setProgress(overallUploadProgress(), 'Uploaded ' + it.path);
  });
}
function runUploadQueue(){
  if (uploadRunning) return Promise.resolve();
  if (!uploadItems.length) return Promise.resolve();
  uploadRunning = true;
  var submitBtn = $('uploadSubmit');
  if (submitBtn) setBtnLoading(submitBtn, true, 'Loading... Uploading');
  $('uploadProgress').classList.remove('hidden');
  var folderP = isOwnerUser()
    ? Promise.resolve('')
    : ensureDriveToken().then(function(){
        return findOrCreateUserFolder(state.user.username);
      });
  return folderP.then(function(folderId){
    var chain = Promise.resolve();
    uploadItems.forEach(function(it){
      chain = chain.then(function(){
        if (it.status === 'done') return;
        /* Tool abhi nahi bana aur pehli koshish fail hui to baaki
           queued rehti hain — Retry se wahin se dobara chalega. */
        if (!uploadToolId && uploadItems.some(function(x){
          return x.status === 'failed';
        })) return;
        return uploadOneItem(it, folderId).catch(function(err){
          it.status = 'failed';
          it.error = (err && err.message) || 'Upload failed.';
          updateUploadRow(it);
          renderUploadFileList();
        });
      });
    });
    return chain;
  }).then(function(){
    uploadRunning = false;
    if (submitBtn) setBtnLoading(submitBtn, false);
    renderUploadFileList();
    var failed = uploadItems.filter(function(it){ return it.status === 'failed'; });
    var doneCount = uploadItems.filter(function(it){ return it.status === 'done'; }).length;
    if (!failed.length && doneCount === uploadItems.length && uploadToolId) {
      $('uploadProgress').classList.add('hidden');
      toast(state.user && state.user.isOwner
        ? 'Tool published with ' + doneCount + ' file(s).'
        : state.user && state.user.isVip
          ? 'VIP tool uploaded (' + doneCount + ' file(s)). It is first in the Owner review queue.'
          : 'Tool uploaded (' + doneCount + ' file(s)). It will become public after the Owner reviews and approves it.');
      uploadItems = []; uploadToolId = ''; uploadMeta = null;
      uploadShowLimit = UPLOAD_LIST_CAP;
      $('uploadForm').reset();
      var rf = $('upReadmeField'); if (rf) rf.classList.remove('hidden');
      syncVipUploadOption(); renderUploadFileList(); syncUploadHint();
      showView('home'); loadTools(); loadMyTools();
    } else if (failed.length) {
      setProgress(overallUploadProgress(),
        doneCount + ' of ' + uploadItems.length + ' files uploaded — ' +
        failed.length + ' failed. Fail wali file par Retry dabao, baaki mehfooz hain.');
      if (submitBtn) submitBtn.textContent = 'Retry failed files';
      toast(failed.length + ' file(s) fail huin — Retry dabao. Baaki files upload ho chuki hain, dobara nahi jayengi.');
    }
  }).catch(function(err){
    uploadRunning = false;
    if (submitBtn) setBtnLoading(submitBtn, false);
    $('uploadError').innerHTML = '<div class="form-error">' + esc(err.message || 'Upload failed.') + '</div>';
  });
}
$('upFile').addEventListener('change', function(){
  var files = Array.prototype.slice.call($('upFile').files || []);
  if (!files.length) return;
  $('upFile').value = '';
  addUploadFiles(files.map(function(f){
    return {file:f, path:f.webkitRelativePath || f.name};
  }));
  syncUploadHint();
});
var upFolderBtn = $('upFolderBtn'), upFolderInput = $('upFolder');
if (upFolderBtn && upFolderInput) {
  upFolderBtn.addEventListener('click', function(){ upFolderInput.click(); });
  upFolderInput.addEventListener('change', function(){
    var files = Array.prototype.slice.call(upFolderInput.files || []);
    upFolderInput.value = '';
    addUploadFiles(files.map(function(f){
      return {file:f, path:f.webkitRelativePath || f.name};
    }));
    syncUploadHint();
  });
}
$('uploadForm').addEventListener('submit', function(e){
  e.preventDefault();
  if (!requireLogin('upload tools')) return;
  /* Tool ban chuka hai aur kuch files fail hain: submit = retry,
     naya tool nahi banta. */
  if (uploadToolId || uploadItems.some(function(it){ return it.status === 'failed'; })) {
    uploadItems.forEach(function(it){
      if (it.status === 'failed') { it.status = 'queued'; it.error = ''; it.progress = 0; }
    });
    renderUploadFileList();
    runUploadQueue();
    return;
  }
  var title = $('upTitle').value.trim(),
      category = $('upCategory').value,
      description = $('upDesc').value.trim(),
      readme = $('upReadme').value.trim(),
      topics = $('upTopics').value.trim(),
      language = $('upLanguage').value.trim(),
      license = $('upLicense').value,
      version = $('upVersion').value.trim().replace(/^v/i, '') || '1.0.0',
      visibility = (document.querySelector('input[name="upVisibility"]:checked') || {}).value || 'public',
      addReadme = $('upAddReadme') ? $('upAddReadme').checked : true;
  function fail(msg){ $('uploadError').innerHTML = '<div class="form-error">' + esc(msg) + '</div>'; }
  $('uploadError').innerHTML = '';
  if (!title) return fail('Please give your tool a title.');
  if (CATEGORIES.indexOf(category) === -1) return fail('Please choose a category.');
  if (description.length < 20) return fail('Please write a proper description (at least 20 characters) so members and the Owner can judge the tool.');
  if (!/^[0-9]+(\.[0-9]+){0,3}([.-][A-Za-z0-9]+)?$/.test(version)) return fail('Version aisa likho: 1.0.0');
  var topicList = topics ? topics.split(',').map(function(x){ return x.trim(); }).filter(Boolean) : [];
  if (topicList.length > 8) return fail('Zyada se zyada 8 topics do.');
  if (visibility === 'followers' && !(state.user && (state.user.isVip || state.user.isOwner)))
    return fail('Followers-only tools are a VIP feature — your followers can see them, guests and non-followers cannot.');
  if (!uploadItems.length)
    return fail('Please add at least one tool file. Drag & drop files or a folder, or click to choose. Limit: 10,000 files, 1 GB total.');
  if (uploadItems.length > MAX_UPLOAD_FILES)
    return fail('Ek tool mein zyada se zyada 10,000 files ho sakti hain.');
  if (uploadTotalSize() > MAX_FILE)
    return fail('Kul size ' + fmtSize(uploadTotalSize()) + ' hai — 1 GB total limit se zyada. Kuch files remove karo.');
  uploadMeta = {title:title, category:category, description:description,
    readme:readme, addReadme:addReadme, topics:topics, language:language,
    license:license, version:version, visibility:visibility};
  if (!isOwnerUser() && !driveTokenValid())
    fail('Drive is not connected yet — connecting now. Allow the Google popup, then your upload will continue.');
  runUploadQueue();
});

/* ---------------- paste & shortcut rules ----------------
   Paste is blocked ONLY on the Sign-in page (username + password
   fields). OTP / recovery fields, the README editor and every
   other field accept paste normally, like GitHub. Dragging text
   into the sign-in fields is blocked too, so the rule cannot be
   bypassed by drop instead of paste.                            */
function isSignInField(el){
  return !!el && (el.id === 'liUsername' || el.id === 'liPassword');
}
document.addEventListener('paste', function(e){
  if (!isSignInField(e.target)) return;
  e.preventDefault();
  toast('Paste is disabled on the Sign-in page. Type your username and password by hand.');
});
document.addEventListener('drop', function(e){
  if (!isSignInField(e.target)) return;
  e.preventDefault();
  toast('Paste is disabled on the Sign-in page. Type your username and password by hand.');
});
document.addEventListener('contextmenu', function(e){ e.preventDefault(); });
document.addEventListener('keydown', function(e){
  if (e.key === 'Escape') { closeUserMenu();
    Array.prototype.forEach.call(document.querySelectorAll('.modal-back:not(.hidden)'),
      function(m){ m.classList.add('hidden'); m.setAttribute('aria-hidden', 'true'); });
    return;
  }
  var key = (e.key || '').toLowerCase();
  if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test((e.target && e.target.tagName) || '')) {
    var si = $('searchInput');
    if (si && !document.body.classList.contains('auth-mode')) { e.preventDefault(); si.focus(); }
    return;
  }
  if (e.key === 'F12' ||
      ((e.ctrlKey || e.metaKey) && e.shiftKey && ['i','j','c'].indexOf(key) !== -1) ||
      ((e.ctrlKey || e.metaKey) && key === 'u')) {
    e.preventDefault();
  }
});

/* ---------------- theme (white / black) ---------------- */
function applyTheme(t){
  if (t !== 'dark') t = 'light';
  document.documentElement.setAttribute('data-theme', t);
  try { sessionStorage.setItem('nullall_theme', t); } catch(e){}
  var label = $('themeToggleLabel');
  if (label) label.textContent = (t === 'dark') ? 'Light' : 'Dark';
  var authLabel = $('authThemeToggleLabel');
  if (authLabel) authLabel.textContent = (t === 'dark') ? 'Light' : 'Dark';
  var btn = $('themeToggle');
  if (btn) btn.innerHTML = icon(t === 'dark' ? 'sun' : 'moon');
  var abtn0 = $('authThemeToggle');
  if (abtn0) abtn0.innerHTML = icon(t === 'dark' ? 'sun' : 'moon');
  if (btn) btn.setAttribute('aria-label',
    (t === 'dark') ? 'Switch to white theme' : 'Switch to black theme');
  syncThemeLabels();
  var authBtn = $('authThemeToggle');
  if (authBtn) authBtn.setAttribute('aria-label',
    (t === 'dark') ? 'Switch to white theme' : 'Switch to black theme');
  var meta = $('colorSchemeMeta');
  if (meta) meta.setAttribute('content', (t === 'dark') ? 'dark' : 'light');
  /* Favicon follows the theme: black logo on white, white logo on black. */
  try {
    var fav = $('favicon');
    if (fav) fav.setAttribute('href', t === 'dark' ? 'logo-white.png' : 'logo-black.png');
  } catch(e){}
}
function syncThemeLabels(){
  var t = currentTheme();
  Array.prototype.forEach.call(document.querySelectorAll('[data-theme-label]'), function(el){
    el.textContent = (t === 'dark') ? 'Light' : 'Dark';
  });
}
function currentTheme(){
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

/* ---------------- init ---------------- */
/* ---------------- FX engine (animations.css ke saath) ----------------
   Ripple + staggered entrance + count-up. Koi markup hard-code nahi:
   ek MutationObserver har naya render khud scan kar leta hai, is liye
   future views bhi automatic animate honge. Respect: reduced-motion. */
var FX_SEEN = typeof WeakSet !== 'undefined' ? new WeakSet() : null;
var FX_BOX_IDX = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
var FX_PENDING = false;

function fxReducedMotion(){
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
  catch (e) { return false; }
}

function fxRipple(){
  document.addEventListener('click', function(ev){
    var el = ev.target && ev.target.closest ? ev.target.closest('.btn, button') : null;
    if (!el || el.disabled || el.classList.contains('no-fx')) return;
    var rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    var d = Math.max(rect.width, rect.height) * 2;
    var s = document.createElement('span');
    s.className = 'fx-ripple';
    s.style.width = s.style.height = d + 'px';
    s.style.left = (ev.clientX - rect.left - d / 2) + 'px';
    s.style.top = (ev.clientY - rect.top - d / 2) + 'px';
    el.appendChild(s);
    setTimeout(function(){ if (s.parentNode) s.parentNode.removeChild(s); }, 640);
  }, true);
}

function fxStagger(){
  if (!FX_SEEN) return;
  var items = document.querySelectorAll('.tool-card,.person-card,.settings-nav-item');
  for (var k = 0; k < items.length; k++) {
    var el = items[k];
    if (FX_SEEN.has(el)) continue;
    FX_SEEN.add(el);
    var box = el.parentElement || document.body;
    var i = FX_BOX_IDX.get(box) || 0;
    FX_BOX_IDX.set(box, i + 1);
    el.style.setProperty('--i', String(Math.min(i, 10))); /* lambi list par bhi fast */
    el.classList.add('fx-in');
  }
  fxCountUp();
}

function fxCountUp(){
  if (fxReducedMotion()) return;
  var els = document.querySelectorAll('.cnum:not(.counted)');
  for (var k = 0; k < els.length; k++) {
    var el = els[k];
    el.classList.add('counted');
    var target = Number(el.getAttribute('data-v')) || 0;
    if (target < 2 || typeof requestAnimationFrame !== 'function') continue;
    el.classList.add('go');
    (function(el2, target2){
      var t0 = 0, dur = 700;
      requestAnimationFrame(function step(ts){
        if (!t0) t0 = ts;
        var p = Math.min(1, (ts - t0) / dur);
        var eased = 1 - Math.pow(1 - p, 3);
        el2.textContent = String(Math.round(target2 * eased));
        if (p < 1) requestAnimationFrame(step);
      });
    })(el, target);
  }
}

function initCinematic(){
  /* Scroll progress bar + back-to-top + section accent shift.
     Passive scroll + rAF throttle: fast, hang nahi hota. */
  var bar = $('scrollProgress'), top = $('backToTop'), ticking = false;
  function onScroll(){
    if (ticking) return; ticking = true;
    requestAnimationFrame(function(){
      ticking = false;
      var y = window.scrollY || 0;
      var max = document.documentElement.scrollHeight - window.innerHeight;
      if (bar) bar.style.width = (max > 0 ? Math.min(100, y / max * 100) : 0) + '%';
      if (top) top.classList.toggle('visible', y > 700);
    });
  }
  window.addEventListener('scroll', onScroll, {passive:true});
  onScroll();
  if (top) top.addEventListener('click', function(){
    var reduce = window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({top:0, behavior: reduce ? 'auto' : 'smooth'});
  });
  try {
    var so = new IntersectionObserver(function(entries){
      var best = null;
      entries.forEach(function(e){
        if (e.isIntersecting &&
            (!best || e.intersectionRatio > best.intersectionRatio)) best = e;
      });
      if (best) document.documentElement.setAttribute(
        'data-accent', best.target.getAttribute('data-accent') || 'red');
    }, {rootMargin:'-20% 0px -60% 0px', threshold:[0, .1, .3]});
    Array.prototype.forEach.call(
      document.querySelectorAll('[data-accent]'),
      function(el){ so.observe(el); });
  } catch (e) { /* purana browser: red accent hi rahega */ }
}
function initFx(){
  initCinematic();
  fxRipple();
  try {
    var mo = new MutationObserver(function(){
      if (FX_PENDING) return;
      FX_PENDING = true;
      setTimeout(function(){ FX_PENDING = false; fxStagger(); }, 90);
    });
    mo.observe(document.body, {childList: true, subtree: true});
  } catch (e) { /* purana browser: bas pehla scan chalega */ }
  /* Smooth scroll for [data-scroll] targets (hero CTA). */
  document.addEventListener('click', function(ev){
    var el = ev.target && ev.target.closest ? ev.target.closest('[data-scroll]') : null;
    if (!el) return;
    var rawTarget = String(el.getAttribute('data-scroll') || '').replace(/^#/, '');
    var target = rawTarget ? document.getElementById(rawTarget) : null;
    if (target && target.scrollIntoView) target.scrollIntoView({behavior: 'smooth', block: 'start'});
  });
  fxStagger();
}

/* ---------------- GitHub-style drag & drop upload ----------------
   Every file input (tool file, new-version file, profile image)
   becomes a dashed drop zone: drag a file onto it, or click to
   browse — exactly like GitHub. The same size/type checks as the
   normal picker run before the file is accepted, and dropping a
   file anywhere else on the page never navigates away.         */
function dropZoneLabel(input){
  if (input.id === 'profileImageFile' || input.id === 'settingsImageFile')
    return 'Drag & drop your profile image here, or click to choose it';
  if (input.id === 'relFile')
    return 'Drag & drop the new version file here, or click to choose it';
  if (input.id === 'upFile')
    return 'Drag & drop files or a whole folder here, or click to choose files';
  return 'Drag & drop your tool file here, or click to choose it';
}
function dropZoneSub(input){
  return input.id === 'upFile'
    ? 'Up to 10,000 files · 1 GB total · folder structure rehta hai'
    : 'One file at a time';
}
/* Folder drop: webkitGetAsEntry se poora tree, path ke saath.
   readEntries batch mein aata hai — khaali batch tak parho. */
function collectDroppedEntries(dataTransfer){
  var items = dataTransfer && dataTransfer.items;
  var entries = [];
  if (items) {
    for (var i = 0; i < items.length; i++) {
      var en = items[i].webkitGetAsEntry && items[i].webkitGetAsEntry();
      if (en) entries.push(en);
    }
  }
  if (!entries.length) {
    var files = Array.prototype.slice.call((dataTransfer && dataTransfer.files) || []);
    return Promise.resolve(files.map(function(f){
      return {file:f, path:f.webkitRelativePath || f.name};
    }));
  }
  var out = [];
  function walk(entry, prefix){
    return new Promise(function(resolve){
      if (entry.isFile) {
        entry.file(function(f){
          out.push({file:f, path:prefix + entry.name});
          resolve();
        }, function(){ resolve(); });
      } else if (entry.isDirectory) {
        var reader = entry.createReader();
        var readBatch = function(){
          reader.readEntries(function(batch){
            if (!batch.length) { resolve(); return; }
            var chain = Promise.resolve();
            Array.prototype.forEach.call(batch, function(child){
              chain = chain.then(function(){
                return walk(child, prefix + entry.name + '/');
              });
            });
            chain.then(readBatch);
          }, function(){ resolve(); });
        };
        readBatch();
      } else resolve();
    });
  }
  var chain = Promise.resolve();
  entries.forEach(function(en){
    chain = chain.then(function(){ return walk(en, ''); });
  });
  return chain.then(function(){ return out; });
}
function dropFileProblem(input, file){
  if (!file) return 'No file was dropped.';
  if (input.id === 'profileImageFile' || input.id === 'settingsImageFile') {
    if (!profileImageMime(file))
      return 'Profile image sirf asal image ho sakti hai: PNG, JPG, GIF, WebP, BMP, AVIF, SVG, ICO, TIFF ya HEIC/HEIF.';
    var limit = (state.user && state.user.isOwner) ? 10 * 1024 * 1024 : 5 * 1024 * 1024;
    if (!file.size || file.size > limit)
      return 'Profile image maximum ' + fmtSize(limit) + ' ho sakti hai.';
    return '';
  }
  if (!file.size) return 'That file is empty. Choose a real file.';
  if (file.size > MAX_FILE) return 'That file is ' + fmtSize(file.size) + ' — over the 1 GB limit. Choose a smaller file.';
  return '';
}
function enhanceDropZone(input){
  if (!input || input.getAttribute('data-dropzone') === '1') return;
  input.setAttribute('data-dropzone', '1');
  var zone = document.createElement('div');
  zone.className = 'dropzone';
  zone.setAttribute('role', 'button');
  zone.setAttribute('tabindex', '0');
  zone.setAttribute('aria-label', dropZoneLabel(input));
  var text = document.createElement('div');
  text.className = 'dropzone-text';
  text.innerHTML = icon('upload') + '<span>' + esc(dropZoneLabel(input)) + '</span>' +
    '<small>' + esc(dropZoneSub(input)) + '</small>';
  input.parentNode.insertBefore(zone, input);
  zone.appendChild(text);
  zone.appendChild(input);
  input.classList.add('dropzone-input');
  function showFile(){
    if (input.id === 'upFile') {
      zone.classList.toggle('has-file', uploadItems.length > 0);
      text.innerHTML = uploadItems.length
        ? icon('check') + '<span>' + uploadItems.length + ' file(s) ready</span><small>' +
          esc(fmtSize(uploadTotalSize())) + ' / 1 GB — aur drop karo ya click karke aur chuno.</small>'
        : icon('upload') + '<span>' + esc(dropZoneLabel(input)) + '</span>' +
          '<small>' + esc(dropZoneSub(input)) + '</small>';
      return;
    }
    var f = input.files && input.files[0];
    zone.classList.toggle('has-file', !!f);
    text.innerHTML = f
      ? icon('check') + '<span>' + esc(f.name) + '</span><small>' + esc(fmtSize(f.size)) +
        ' — ready. Drop another file or click to change it.</small>'
      : icon('upload') + '<span>' + esc(dropZoneLabel(input)) + '</span>' +
        '<small>' + esc(dropZoneSub(input)) + '</small>';
  }
  input.addEventListener('change', showFile);
  zone.addEventListener('click', function(e){
    if (e.target !== input) input.click();
  });
  zone.addEventListener('keydown', function(e){
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); }
  });
  ['dragenter', 'dragover'].forEach(function(name){
    zone.addEventListener(name, function(e){
      e.preventDefault(); e.stopPropagation();
      zone.classList.add('drag-over');
    });
  });
  ['dragleave', 'dragend'].forEach(function(name){
    zone.addEventListener(name, function(e){
      e.preventDefault(); e.stopPropagation();
      zone.classList.remove('drag-over');
    });
  });
  zone.addEventListener('drop', function(e){
    e.preventDefault(); e.stopPropagation();
    zone.classList.remove('drag-over');
    if (input.id === 'upFile') {
      collectDroppedEntries(e.dataTransfer).then(function(entries){
        if (!entries.length) { toast('Koi file nahi mili — files ya folder drop karo.'); return; }
        addUploadFiles(entries);
        syncUploadHint(); showFile();
      });
      return;
    }
    var files = e.dataTransfer && e.dataTransfer.files;
    if (!files || !files.length) return;
    if (files.length > 1) { toast('One file at a time — drop a single file.'); return; }
    var problem = dropFileProblem(input, files[0]);
    if (problem) { toast(problem); return; }
    try {
      var dt = new DataTransfer();
      dt.items.add(files[0]);
      input.files = dt.files;
      if (!input.files || !input.files[0]) throw new Error('drop unsupported');
    } catch (err) {
      toast('Drag & drop is not supported in this browser. Click to choose the file instead.');
      return;
    }
    showFile();
    input.dispatchEvent(new Event('change', {bubbles: true}));
  });
  showFile();
}
function initDropZones(){
  /* A file dropped outside a zone must not open/navigate the page. */
  ['dragover', 'drop'].forEach(function(name){
    document.addEventListener(name, function(e){
      if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') !== -1)
        e.preventDefault();
    });
  });
  function scan(){
    Array.prototype.forEach.call(
      document.querySelectorAll('input[type="file"]'), enhanceDropZone);
  }
  scan();
  /* Profile/settings/release file inputs render later — catch them. */
  try {
    var mo = new MutationObserver(function(){ scan(); });
    mo.observe(document.body, {childList: true, subtree: true});
  } catch (e) {}
}

/* ---------------- README editor: Write / Preview (GitHub style) -- */
function bindReadmeTabs(ta, preview, writeTab, previewTab){
  if (!ta || !preview || !writeTab || !previewTab) return;
  function show(previewMode){
    writeTab.classList.toggle('active', !previewMode);
    previewTab.classList.toggle('active', previewMode);
    writeTab.setAttribute('aria-selected', previewMode ? 'false' : 'true');
    previewTab.setAttribute('aria-selected', previewMode ? 'true' : 'false');
    ta.classList.toggle('hidden', previewMode);
    preview.classList.toggle('hidden', !previewMode);
    if (previewMode) {
      preview.innerHTML = ta.value.trim()
        ? renderReadme(ta.value)
        : '<p style="color:var(--muted)">Nothing to preview yet — write your README first.</p>';
    }
  }
  writeTab.addEventListener('click', function(){ show(false); ta.focus(); });
  previewTab.addEventListener('click', function(){ show(true); });
}
function initReadmeEditor(){
  bindReadmeTabs($('upReadme'), $('upReadmePreview'),
    $('readmeWriteTab'), $('readmePreviewTab'));
  /* Add a README checkbox: band ho to editor chhup jata hai. */
  var addReadme = $('upAddReadme'), readmeField = $('upReadmeField');
  if (addReadme && readmeField) {
    var sync = function(){ readmeField.classList.toggle('hidden', !addReadme.checked); };
    addReadme.addEventListener('change', sync); sync();
  }
  /* Tool name availability (GitHub create-repository jaisa). */
  var title = $('upTitle'), hint = $('upTitleHint'), timer = null, seq = 0;
  if (title && hint) {
    title.addEventListener('input', function(){
      syncToolNamePath();
      clearTimeout(timer);
      var name = title.value.trim();
      if (!name) {
        hint.innerHTML = 'Great tool names are short and memorable. Your tool will live at <b id="upTitlePath"></b>.';
        syncToolNamePath(); return;
      }
      if (!state.user) {
        hint.textContent = 'Log in to check if this name is available.';
        return;
      }
      hint.textContent = 'Checking availability…';
      var my = ++seq;
      timer = setTimeout(function(){
        api('checkToolName', {title:name}).then(function(res){
          if (my !== seq) return;
          hint.innerHTML = res.available
            ? '<span class="name-ok">✓ ' + esc(name) + ' is available.</span>'
            : '<span class="name-taken">✕ ' + esc(res.reason || 'Ye naam pehle se hai.') + '</span>';
        }).catch(function(){ if (my === seq) hint.textContent = ''; });
      }, 450);
    });
  }
}

function init(){
  initAvatarFallback();
  initFx();
  initDropZones();
  initReadmeEditor();
  applyTheme(currentTheme());
  $('themeToggle').addEventListener('click', function(){
    applyTheme(currentTheme() === 'dark' ? 'light' : 'dark');
  });
  $('authThemeToggle').addEventListener('click', function(){
    applyTheme(currentTheme() === 'dark' ? 'light' : 'dark');
  });
  $('backendBanner').classList.toggle('hidden', BACKEND_CONNECTED);
  $('footerMode').textContent = BACKEND_CONNECTED
    ? 'Connected to the NullAll backend.'
    : 'Backend not connected yet — no tools or accounts are shown until NullAll is connected.';
  $('upCategory').innerHTML = CATEGORIES.map(function(c){
    return '<option>' + esc(c) + '</option>';
  }).join('');
  if (BACKEND_CONNECTED && !DRIVE_READY)
    driveStatus(false, 'Google Drive upload is not configured yet — the Google OAuth Client ID still needs to be added.');
  renderHeader();
  if (window.location.hash === '#upload') {
    if (state.token) showView('upload'); else openAuth('login', 'Log in to upload tools.');
  }
  else if (window.location.hash === '#settings') {
    if (state.token) { showView('settings'); } else openAuth('login', 'Log in to open settings.');
  }
  else if (window.location.hash === '#how') showView('how');
  var startAuthTab = AUTH_HASHES[window.location.hash];
  if (startAuthTab && !state.token) openAuth(startAuthTab);
  else if (startAuthTab) clearAuthHash();
  var sharedToolId = '';
  try { sharedToolId = new URLSearchParams(window.location.search).get('tool') || ''; } catch(e){}
  function openShared(){ if (sharedToolId) openTool(sharedToolId); }
  loadTools().then(openShared);
  if (state.token && BACKEND_CONNECTED) {
    /* Refresh par sign-in barqarar: token backend se verify karo.
       Sirf asal auth error (session khatam / doosri device) par
       sign-out karo; network/timeout par token rakho aur ek dafa
       dobara try karo taake refresh par bar bar sign-in na karna pare. */
    var restoreTry = function(attempt){
      api('me', {}).then(function(res){
        state.user = res.user; renderHeader(); loadTools(); loadNotices(); loadMyTools();
        if (window.location.hash === '#settings') openSettings();
      }).catch(function(err){
        if (isAuthError(err)) {
          setSession('', null);
          if (/doosri device/i.test(err.message || '')) {
            openAuth('login', err.message);
          }
        } else if (attempt < 1) {
          setTimeout(function(){ restoreTry(attempt + 1); }, 1500);
        } else {
          toast('Connection slow hai — sign-in save hai, page refresh karne par wapas aa jayega.');
        }
      });
    };
    restoreTry(0);
  } else if (state.token) {
    setSession('', null);
  }
}
init();
})();
