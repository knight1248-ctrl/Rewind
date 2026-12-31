'use strict';
{
const $ = (i) => document.getElementById(i), all = (s) => [...document.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const FILTERS = { Normal: 'none', Faded: 'contrast(.8) brightness(1.1) saturate(.7) sepia(.2)', Warm: 'sepia(.45) saturate(1.5)', 'B&W': 'grayscale(1) contrast(1.15)' };
const THEMES = ['classic', 'midnight', 'pink'], DAY = 864e5, VIEWS = ['auth', 'welcome', 'feed', 'person', 'new', 'add', 'account', 'reports'];
const COLORS = ['#b8325a', '#1f7a5c', '#5b4bab', '#a34a16', '#1b6d94', '#6a5a1c', '#8a3a8c', '#4a5a6a'];
const filt = (f) => FILTERS[f] || 'none';
const cfg = window.REWIND || {}, home = location.origin + location.pathname;
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} } };

let sb = null, me = null, view = '', authMode = 'login', invite = null, busy = false;
let posts = new Map(), feed = null, feedEnd = false, person = null, tab = 'posts';
let open = null, comments = {}, drafts = {}, pending = false;
const blank = () => ({ text: '', kind: 'text', choices: ['', ''], days: 1, filter: 'Normal', join: false });
let draft = blank(), photo = null, upPath = null, newId = null, editId = null, edit = {}, sending = false;

/* ---- talking to the server ---- */
const rpc = async (fn, args) => { const { data, error } = await sb.rpc(fn, args); if (error) throw error; return data; };
const SAY = { SIGN_IN: 'Please log in again.', BANNED: 'This account has been removed from Rewind.', NOT_FOUND: "That isn't available any more.", SLOW_DOWN: 'That is a lot at once. Try again later.', TAKEN: 'Someone already has that handle.', BAD_HANDLE: 'Handles are 2 to 20 letters, numbers, or underscores.', CLOSED: 'Voting has closed.', TOP8_FULL: 'Your Top 8 is full. Take someone out first.', BAD_POLL: 'A poll needs a question and at least two choices.', EMPTY: 'Write something first.', OWNER: "You run Rewind, so this account can't be deleted here.", photo: 'That photo could not be opened. Try a JPEG or PNG.', slow: 'This is taking a while. Check your connection and try again.' };
const why = (e) => SAY[e?.message] || SAY[e?.code] || (/fetch|network|load failed/i.test(e?.message || '') ? 'No connection. Check your internet and try again.' : /exceeded the maximum|quota|limit/i.test(e?.message || '') ? 'That is over the limit right now. Try again later.' : 'That did not go through. Try again in a moment.');
const gate = (e) => { if (['BANNED', 'SIGN_IN', 'NO_PROFILE'].includes(e?.message)) { leave(e.message === 'BANNED' ? SAY.BANNED : 'Please log in again.'); return true; } };
const run = async (fn, back) => { try { return await fn(); } catch (e) { if (!gate(e)) { toast(why(e)); back?.(); } } };
const timed = (p, ms = 45000) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no({ code: 'slow' }), ms); })]).finally(() => clearTimeout(t)); };
let tt; const toast = (m) => { $('toast').textContent = m; $('toast').hidden = false; clearTimeout(tt); tt = setTimeout(() => { $('toast').hidden = true; }, 5000); };
const note = (m) => { $('note').textContent = m || ''; $('note').hidden = !m; };

/* Photos are private. Each one gets a link that works for a few hours. */
const links = new Map(), HOURS = 6; let signing = false;
const src = (p) => { const l = links.get(p); return l && l.until > Date.now() ? l.url : ''; };
const img = (p, alt = '', style = '') => `<img data-p="${esc(p)}" ${src(p) ? `src="${esc(src(p))}"` : ''} alt="${esc(alt)}" style="${style}">`;
const hydrate = async () => {
  if (signing || !sb) return; const need = [...new Set(all('img[data-p]').filter((i) => !i.getAttribute('src')).map((i) => i.dataset.p))].slice(0, 100); if (!need.length) return;
  signing = true; let good = false;
  try { const { data, error } = await sb.storage.from('photos').createSignedUrls(need, HOURS * 3600); if (error) throw error; good = true;
    data.forEach((d, i) => { if (d.signedUrl) links.set(need[i], { url: d.signedUrl, until: Date.now() + (HOURS - .5) * 36e5 }); });
    all('img[data-p]').forEach((i) => { if (i.getAttribute('src')) return; const u = src(i.dataset.p); if (u) i.src = u; else if (need.includes(i.dataset.p)) gone(i); });
  } catch {} finally { signing = false; }
  if (good && all('img[data-p]').some((i) => !i.getAttribute('src'))) hydrate();
};
const gone = (i) => { const p = i.closest('.pic'); if (p) { p.style.aspectRatio = ''; p.innerHTML = '<span class="gone">Photo unavailable</span>'; } else i.remove(); };
const shrink = async (file, max) => { const url = URL.createObjectURL(file); try { const im = new Image(); im.src = url; await im.decode(); const k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k)); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height); const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', .84)); if (!blob) throw 0; return { blob, w: c.width, h: c.height }; } catch { throw { code: 'photo' }; } finally { URL.revokeObjectURL(url); } };
let uid = null;
const upload = async (kind, blob) => { const path = `${kind}/${uid}/${crypto.randomUUID()}.jpg`; const { error } = await timed(sb.storage.from('photos').upload(path, blob, { contentType: 'image/jpeg', cacheControl: '21600' }), 60000); if (error) throw error; return path; };
const drop = (p) => { if (p) sb.storage.from('photos').remove([p]).catch(() => {}); };

/* ---- small pieces ---- */
const ago = (t) => { const s = (Date.now() - new Date(t)) / 1000; if (s < 60) return 'now'; if (s < 3600) return Math.floor(s / 60) + 'm'; if (s < 86400) return Math.floor(s / 3600) + 'h'; if (s < 604800) return Math.floor(s / 86400) + 'd'; const d = new Date(t); return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(d.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) }); };
const lastOn = (t) => { const s = (Date.now() - new Date(t)) / 1000; if (s < 180) return 'Online'; const d = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / DAY + .5); return d < 1 ? 'On today' : d === 1 ? 'On yesterday' : 'On ' + ago(t) + (/d$/.test(ago(t)) ? ' ago' : ''); };
const color = (h) => COLORS[[...(h || '')].reduce((a, c) => a + c.codePointAt(0), 0) % 8];
const face = (p, size = 44, extra = '') => `<span class="sq" aria-hidden="true" style="width:${size}px;height:${size}px;font-size:${Math.round(size * .38)}px;background:${p.handle === me?.handle || p.owner ? '#2347d9' : color(p.handle || p.name)};${extra}">${p.photo ? img(p.photo) : esc([...(p.name || '?').trim()][0]?.toUpperCase())}</span>`;
const names = (l) => l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + (l.length > 2 ? ',' : '') + ' and ' + l[l.length - 1];
const err = (id, m) => { $(id).textContent = m || ''; $(id).hidden = !m; if (m) $(id).scrollIntoView({ block: 'nearest' }); };
let yes = null; const ask = (h, p, fn, word = 'Delete') => { $('a-yes').textContent = word; $('a-h').textContent = h; $('a-p').textContent = p; yes = fn; $('d-ask').showModal(); };
$('a-yes').onclick = () => { $('d-ask').close(); yes?.(); };
const menu = (title, items) => { $('m-h').textContent = title; $('m-list').innerHTML = items.map(([t], i) => `<button class="btn" data-m="${i}">${esc(t)}</button>`).join(''); $('m-list').onclick = (e) => { const b = e.target.closest('[data-m]'); if (b) { $('d-menu').close(); items[+b.dataset.m][1](); } }; $('d-menu').showModal(); };

/* ---- posts ---- */
const pollHTML = (p) => { const o = p.options || [], ended = Date.now() > new Date(p.closes), total = p.votes.reduce((a, b) => a + b, 0), show = p.vote !== null || ended, l = new Date(p.closes) - Date.now();
  return `<div class="poll">${o.map((t, i) => { const n = total ? Math.round(p.votes[i] / total * 100) : 0; return `<button class="opt" data-act="vote" data-i="${i}" aria-pressed="${p.vote === i}"${ended ? ' disabled' : ''}>${show ? `<i style="width:${n}%"></i>` : ''}<span>${esc(t)}${p.vote === i ? ' (your vote)' : ''}</span>${show ? `<b>${n}%</b>` : ''}</button>`; }).join('')}<span>${total} vote${total === 1 ? '' : 's'}, ${ended ? 'voting closed' : l > DAY ? Math.ceil(l / DAY) + ' days left' : l > 36e5 ? Math.ceil(l / 36e5) + ' hours left' : 'less than an hour left'}</span></div>`; };
const joinHTML = (p) => { const l = [...(p.joined ? ['You'] : []), ...p.joiners.map((j) => j.name.split(' ')[0])]; return `<div class="join">${l.length ? `<div class="ppl">${p.joined ? face(me, 36) : ''}${p.joiners.slice(0, p.joined ? 2 : 3).map((j) => `<button class="bare" data-u="${esc(j.handle)}" aria-label="${esc(j.name)}">${face(j, 36)}</button>`).join('')}</div>` : ''}<p><b>${l.length ? l.length + ' joining' : "Who's joining?"}</b><br>${l.length ? esc(names(l.length > 4 ? [...l.slice(0, 3), l.length - 3 + ' more'] : l)) : 'No one yet.'}</p><button class="btn in" data-act="join" aria-pressed="${p.joined}">${p.joined ? "You're in" : "I'm in"}</button></div>`; };
const commentHTML = (p, k) => { const c = comments[p.id]; return `<div class="cm">${!c ? '<p>Loading…</p>' : c.map((x) => `<div class="c"><span><button class="bare name" data-u="${esc(x.who.handle)}">${esc(x.who.name)}</button> ${esc(x.text)}</span>${x.can_delete ? `<button class="plain" data-act="uncomment" data-c="${esc(x.id)}" aria-label="Delete comment">×</button>` : ''}${x.mine ? '' : `<button class="plain small" data-act="flag" data-c="${esc(x.id)}">Report</button>`}</div>`).join('')}<form data-form="comment"><input type="text" id="${k}-${p.id}" maxlength="300" aria-label="Add a comment" placeholder="Add a comment" value="${esc(drafts[p.id])}"><button class="btn on">Send</button></form></div>`; };
const ICON = { comment: '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h16v11H11l-5 4v-4H4z"/></svg>', repost: '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9l3-3 3 3M7 6v9a2 2 0 0 0 2 2h4M20 15l-3 3-3-3M17 18V9a2 2 0 0 0-2-2h-4"/></svg>', heart: '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20C6 15.500 3.500 12.500 3.500 9A4.500 4.500 0 0 1 12 6.800 4.500 4.500 0 0 1 20.500 9c0 3.500-2.500 6.500-8.500 11z"/></svg>', more: '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h.01M12 12h.01M19 12h.01"/></svg>' };
const card = (id, k) => { const p = posts.get(id); if (!p) return ''; const on = open === id, a = p.mine ? { ...p.author, ...me } : p.author, r = Math.max(.8, Math.min(2.4, (p.w / p.h) || 1.5));
  return `<article class="post" data-id="${id}">${k === 'f' && p.via ? `<button class="bare via" data-u="${esc(p.via.handle)}">${esc(p.via.name)} reposted</button>` : ''}<div class="who"><button class="bare" data-u="${esc(a.handle)}" aria-label="${esc(a.name)}'s page">${face(a)}</button><div><button class="bare name" data-u="${esc(a.handle)}">${esc(a.name)}</button><small>@${esc(a.handle)}</small></div><span>${ago(p.at)}</span></div>
${p.text ? `<button class="say" data-act="comments" aria-expanded="${on}">${esc(p.text)}</button>` : ''}${p.photo ? `<button class="pic" data-act="comments" aria-expanded="${on}" aria-label="Photo. Show comments" style="aspect-ratio:${r}">${img(p.photo, '', 'filter:' + filt(p.filter))}</button>` : ''}${p.kind === 'poll' ? pollHTML(p) : ''}${p.invite ? joinHTML(p) : ''}
<div class="acts"><button data-act="comments" aria-label="Comments, ${p.comments}" aria-expanded="${on}">${ICON.comment}${p.comments}</button><button data-act="repost" class="rp" aria-label="Repost" aria-pressed="${p.reposted}"${p.mine ? ' disabled' : ''}>${ICON.repost}${p.reposts}</button><button data-act="like" class="lk" aria-label="Like" aria-pressed="${p.liked}">${ICON.heart}${p.likes}</button><button data-act="menu" aria-label="More">${ICON.more}</button></div>
${on ? commentHTML(p, k) : ''}</article>`; };
const keep = (l) => l.map((p) => { const old = posts.get(p.id); posts.set(p.id, { ...p, via: p.via || (view === 'person' ? old?.via : null) }); return { id: p.id, sort: p.sort }; });

/* ---- putting Rewind on the home screen ---- */
let prompter = null; const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const installNow = async () => { if (prompter) { const p = prompter; prompter = null; p.prompt(); const { outcome } = await p.userChoice; if (outcome === 'accepted') store.set('rw-app', 'no'); draw(); return; }
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  $('i-how').innerHTML = (ios ? ['Open Rewind in Safari.', 'Tap the Share button.', 'Tap <b>Add to Home Screen</b>, then <b>Add</b>.', 'Open Rewind from your home screen and log in once.'] : ['Open Rewind in Chrome.', 'Tap the three dots at the top.', 'Tap <b>Add to Home screen</b> or <b>Install app</b>, then <b>Install</b>.', 'Open Rewind from your home screen.']).map((t) => `<li>${t}</li>`).join(''); $('d-app').showModal(); };
$('i-ok').onclick = () => $('d-app').close();
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); prompter = e; }); addEventListener('appinstalled', () => { prompter = null; store.set('rw-app', 'no'); toast('Rewind is on your home screen.'); if (me) draw(); });
const appStrip = () => installed() || store.get('rw-app') || !matchMedia('(pointer: coarse)').matches ? '' : '<div class="getapp"><img src="icon-192.png" alt="" width="44" height="44"><p><b>Get the Rewind app</b><br>Free, no app store.</p><button class="btn on" data-install>Install</button><button class="plain" data-later aria-label="Not now">×</button></div>';

/* ---- drawing ---- */
const LOADING = '<p class="empty">Loading…</p>';
const draw = (force) => { const a = document.activeElement, typing = a?.matches?.('.post input'); if (typing && !force) { pending = true; return; } pending = false;
  const id = a?.id, s = typing ? [a.selectionStart, a.selectionEnd] : 0;
  if (view === 'feed') { $('f-me').outerHTML = face(me, 40).replace('class="sq"', 'class="sq" id="f-me"');
    $('alerts').innerHTML = (me.reports ? `<button class="alert" data-go="reports">${me.reports} report${me.reports === 1 ? '' : 's'} to look at</button>` : '') + (me.requests ? `<button class="alert" data-go="me-friends">${me.requests} friend request${me.requests === 1 ? '' : 's'}</button>` : '') + appStrip();
    $('b-feed').innerHTML = !feed ? LOADING : feed.length ? feed.map((x) => card(x.id, 'f')).join('') + (feedEnd ? '<p class="empty"><b>You\'re all caught up.</b>Newest first, only people you follow.</p>' : '<p class="empty"><button class="btn" id="older">Show older posts</button></p>') : '<div class="empty"><b>Nothing here yet</b>Posts from you and your friends show up here, newest first.<br><button class="btn on" data-go="new">Write your first post</button> <button class="btn" data-go="add">Add a friend</button></div>'; }
  if (view === 'person') drawPerson();
  if (typing && $(id)) { $(id).focus({ preventScroll: true }); $(id).setSelectionRange(...s); }
  $('dot').hidden = !me?.requests; hydrate(); };
const row = (p, right = '') => `<div class="prow"><button class="bare" data-u="${esc(p.handle)}">${face(p, 44)}<span><b>${esc(p.name)}</b><br><small>@${esc(p.handle)}</small></span></button>${right}</div>`;
const drawPerson = () => { const p = person?.p; if (!p) { $('p-name').textContent = ''; $('body').innerHTML = LOADING; return; }
  const mine = p.me, friend = p.relation === 'friends', inside = mine || friend; if (!inside) tab = 'posts';
  $('v-person').className = 'view ' + (THEMES.includes(p.theme) ? p.theme : 'classic'); $('back').hidden = mine;
  $('banner').innerHTML = p.banner ? img(p.banner, 'Banner photo') : $('coast').innerHTML; $('photo').innerHTML = face(p, 104) + (p.online ? '<i role="img" aria-label="Online now"></i>' : '');
  $('facts').hidden = !inside; $('facts').innerHTML = (p.tagline ? `<p class="tag">${esc(p.tagline)}</p>` : '') + (inside ? `<span><b>${p.following}</b> following</span><span><b>${p.followers}</b> follower${p.followers === 1 ? '' : 's'}</span>` : ''); $('p-name').textContent = p.name; $('p-handle').textContent = `@${p.handle}, member since ${new Date(p.since).getFullYear()}`;
  const R = { none: 'Add friend', asked: 'Asked', asking: 'Accept', friends: 'Friends' };
  $('p-btns').innerHTML = mine ? '<button class="btn" id="edit">Edit profile</button>' : `<button class="btn ${friend || p.relation === 'none' || p.relation === 'asking' ? 'on' : ''}" data-rel="${p.relation}">${R[p.relation]}</button> <button class="btn" data-more aria-label="More">${ICON.more}</button>`;
  $('p-top').innerHTML = friend ? `<button class="btn" id="p-top8" aria-pressed="${p.in_top8}">${p.in_top8 ? 'In your Top 8. Tap to take out' : 'Put in your Top 8'}</button>` : '';
  const rows = [['City', p.city], ['Interests', p.interests], ['Music', p.music], ['Mood', p.mood]].filter((r) => r[1]);
  $('bio').hidden = !inside; $('p-tabs').hidden = !inside; $('bio').innerHTML = rows.length ? `<dl>${rows.map((r) => `<div><dt>${r[0]}</dt><dd>${esc(r[1])}</dd></div>`).join('')}</dl>` : `<p>${mine ? 'Tap Edit profile to fill in your bio.' : 'No bio yet.'}</p>`;
  all('[data-tab]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.tab === tab)); const d = person[tab];
  $('body').innerHTML = !inside ? `<div class="empty"><b>Friends only</b>${p.relation === 'asked' ? 'You asked to be friends. Their page opens up when they accept.' : `Become friends to see ${esc(p.name)}'s posts.`}</div>` : !d ? LOADING
    : tab === 'posts' ? (mine && d.length ? '<button id="bar" data-go="new">What are you up to?<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="18" height="14" rx="4"/><circle cx="12" cy="13" r="3.500"/><path d="M8 6l1.500-2.500h5L16 6"/></svg></button>' : '') + (d.length ? d.map((x) => card(x.id, 'p')).join('') + (person.end ? '' : '<p class="empty"><button class="btn" id="older-p">Show older posts</button></p>') : `<div class="empty"><b>No posts yet</b>${mine ? '<button class="btn on" data-go="new">Write your first post</button>' : ''}</div>`)
    : tab === 'gallery' ? (d.length ? `<div class="grid">${d.map((g, i) => `<button class="pic" data-view="${i}" aria-label="${esc(g.text || 'Open photo')}">${img(g.photo, '', 'filter:' + filt(g.filter))}</button>`).join('')}</div>` : '<div class="empty"><b>No photos yet</b></div>') : friendsHTML(d, mine);
  sizePin(); };
const friendsHTML = (d, mine) => { const top = d.top8, rest = d.friends.filter((f) => !top.some((t) => t.handle === f.handle)), total = d.friends.length + (d.named?.length || 0);
  return `<div class="ppad">${mine ? `<div class="bar2"><b>${total} friend${total === 1 ? '' : 's'}</b><button class="btn on" data-go="add">Add a friend</button></div>${d.asking.map((p) => `<div class="req">${row(p, `<button class="btn" data-no="${esc(p.handle)}">No</button><button class="btn on" data-yes="${esc(p.handle)}">Accept</button>`)}</div>`).join('')}` : ''}
<div class="bar2"><h2>Top 8</h2>${mine && d.friends.length ? '<button class="plain" id="top-edit">Edit</button>' : ''}</div>${top.length || mine ? `<div class="top8">${top.map((f) => `<button class="bare" data-u="${esc(f.handle)}"><span class="tile" style="background:${f.handle === me.handle ? '#2347d9' : color(f.handle)}">${f.photo ? img(f.photo) : esc([...f.name][0].toUpperCase())}${f.online ? '<i role="img" aria-label="Online"></i>' : ''}</span>${esc(f.name.split(' ')[0])}</button>`).join('')}${mine ? '<span class="open"><span class="tile"></span>Open</span>'.repeat(8 - top.length) : ''}</div>` : '<p>No one yet.</p>'}
${rest.length || d.named?.length ? `<h2>More friends</h2>${rest.map((f) => row(f, f.seen ? `<small>${lastOn(f.seen)}</small>` : '')).join('')}${(d.named || []).map((n) => `<div class="prow"><span class="who2">${face({ name: n.name }, 44)}<span><b>${esc(n.name)}</b><br><small>Not on Rewind yet. Only you see this.</small></span></span><button class="plain" data-unname="${esc(n.id)}">Remove</button></div>`).join('')}` : ''}</div>`; };
const sizePin = () => { const h = document.querySelector('.pin').offsetHeight; if (h) $('v-person').style.setProperty('--ph', h + 'px'); };
const pinObs = new ResizeObserver(sizePin); pinObs.observe(document.querySelector('.pin'));

/* ---- loading ---- */
const loadMe = async () => { me = await rpc('me'); };
const loadFeed = async (more) => { const l = await rpc('feed', { p_before: more && feed?.length ? feed[feed.length - 1].sort : null }); const k = keep(l); if (more) { feed = [...feed, ...k.filter((x) => !feed.some((f) => f.id === x.id))]; feedEnd = l.length < 30; } else if (feed && feed.length > 30 && l.length === 30) { const last = k[29].sort; feed = [...k, ...feed.filter((x) => x.sort < last && !k.some((f) => f.id === x.id))]; } else { feed = k; feedEnd = l.length < 30; } };
const loadPerson = async (h, more) => { const mine = h === me.handle; if (!person || person.h !== h) person = { h }; const at = person;
  if (!more) at.p = mine ? { ...me, relation: 'me' } : await rpc('person', { p_handle: h }); if (person === at && !more) draw();
  if (at.p.relation === 'me' || at.p.relation === 'friends') { if (tab === 'posts') { const l = await rpc('user_posts', { p_handle: h, p_before: more ? at.posts[at.posts.length - 1].sort : null }); const k = keep(l); at.posts = more ? [...at.posts, ...k] : k; at.end = l.length < 30; } if (tab === 'gallery') at.gallery = await rpc('gallery', { p_handle: h }); if (tab === 'friends') at.friends = await rpc('friends_list', { p_handle: mine ? null : h }); }
  if (person === at) draw(more); };
const refresh = async () => { await loadMe(); if (view === 'feed') await loadFeed(); if (view === 'person' && person) { await loadPerson(person.h); return; } draw(); };
const loadComments = async (id) => { const c = await rpc('get_comments', { p_post: id }); comments[id] = c; const p = posts.get(id); if (p) p.comments = c.length; };

/* ---- moving around ---- */
const show = (v) => { view = v; $('boot').hidden = true; for (const n of VIEWS) $('v-' + n).hidden = n !== v; $('nav').hidden = v === 'auth' || v === 'welcome'; const cur = v === 'feed' ? 'feed' : v === 'new' ? 'new' : v === 'person' && person?.h === me?.handle || v === 'add' || v === 'account' ? 'me' : ''; all('nav button').forEach((b) => b.dataset.go === cur ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')); };
const route = async () => { if (!me) return; const h = location.hash.slice(1) || 'feed'; scrollTo(0, 0); note();
  if (h === 'new') { show('new'); return drawNew(); }
  if (h === 'welcome') { show('welcome'); return drawWelcome(); }
  if (h === 'add') { show('add'); $('q').value = ''; $('found').innerHTML = ''; $('link').hidden = true; $('copy').textContent = 'Copy link'; $('qr').innerHTML = qrHTML(); return run(drawWaiting); }
  if (h === 'account') { show('account'); return run(drawAccount); }
  if (h === 'reports' && me.owner) { show('reports'); return run(drawReports); }
  if (h === 'me' || h === 'me-friends' || /^u-[a-z0-9_]{2,20}$/.test(h)) { const who = h.startsWith('u-') ? h.slice(2) : me.handle; if (person?.h !== who) person = { h: who }; tab = h === 'me-friends' ? 'friends' : 'posts'; show('person'); draw(true); try { await loadPerson(who); } catch (e) { if (!gate(e)) { toast(why(e)); if (e.message === 'NOT_FOUND') go('feed'); } } return; }
  show('feed'); draw(true); run(async () => { await loadFeed(); draw(); }, () => { if (!feed) $('b-feed').innerHTML = '<div class="empty"><b>Your feed did not load</b><button class="btn on" data-go="feed">Try again</button></div>'; }); };
const go = (h) => { if (location.hash.slice(1) === h || (!location.hash && h === 'feed')) route(); else location.hash = h; };
addEventListener('hashchange', route);

/* ---- sign up and log in ---- */
const auth = (mode, msg) => { authMode = mode; show('auth'); const T = { signup: ['Your friends\' posts, newest first. No ads, no ranking.', 'Create my page'], login: ['', 'Log in'], forgot: ['Type your email and we\'ll send a link to set a new password.', 'Send the link'], reset: ['Choose a new password.', 'Save password'], sent: [msg, ''] }[mode];
  const on = { name: mode === 'signup', handle: mode === 'signup', email: ['signup', 'login', 'forgot'].includes(mode), pass: ['signup', 'login', 'reset'].includes(mode), age: mode === 'signup' }; for (const k in on) $('w-' + k).hidden = !on[k];
  $('a-lead').textContent = T[0]; $('a-lead').hidden = !T[0]; $('a-go').textContent = T[1]; $('a-go').hidden = !T[1]; $('a-forgot').hidden = mode !== 'login'; $('a-foot').hidden = mode !== 'signup'; $('l-pass').textContent = mode === 'login' ? 'Password' : 'Password (8 or more characters)'; $('a-pass').autocomplete = mode === 'login' ? 'current-password' : 'new-password';
  all('#a-tabs button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.auth === mode)); $('v-auth').classList.toggle('tall', mode !== 'signup'); err('a-err', mode === 'sent' ? '' : msg);
  door(); if (mode === 'signup' && needInvite === null) rpc('check_signup', { p_handle: 'zz_nobody_zz', p_invite: invite }).then((r) => { needInvite = r === 'invite' && !invite; door(); }).catch(() => {});
  if (mode === 'signup' && invite) { const say = (w) => { if (w && authMode === 'signup') $('a-lead').textContent = `${w.name} invited you. ${T[0]}`; }; (host ||= rpc('who_invited', { p_invite: invite }).catch(() => null)).then(say); } };
let host = null, needInvite = null;
const door = () => { const closed = authMode === 'signup' && needInvite === true; $('closed').hidden = !closed; $('af').hidden = closed; };
$('a-show').onclick = () => { const on = $('a-pass').type === 'password'; $('a-pass').type = on ? 'text' : 'password'; $('a-show').textContent = on ? 'Hide' : 'Show'; $('a-show').setAttribute('aria-pressed', on); };
$('af').onsubmit = async (e) => { e.preventDefault(); if (busy || !sb) return; const v = (k) => $('a-' + k).value.trim(), email = v('email'), password = $('a-pass').value, handle = v('handle').replace(/^@+/, '').toLowerCase(), bad = (m) => err('a-err', m); bad();
  if (authMode !== 'reset' && !/^\S+@\S+\.\S+$/.test(email)) return bad('Type your email address.'); if (['signup', 'reset'].includes(authMode) && password.length < 8) return bad('Your password needs at least 8 characters.');
  busy = true; $('a-go').disabled = true;
  try {
    if (authMode === 'signup') { if (!v('name')) return bad('Type your name.'); if (!$('a-age').checked) return bad('You need to be 13 or older to join.');
      const ok = await rpc('check_signup', { p_handle: handle, p_invite: invite }); if (ok !== 'ok') return bad({ bad_handle: SAY.BAD_HANDLE, taken: SAY.TAKEN, invite: invite ? 'That invite link no longer works. Ask your friend for a new one.' : 'Rewind is invite only right now. Ask a friend for their link.' }[ok]);
      const { data, error } = await timed(sb.auth.signUp({ email, password, options: { data: { name: v('name'), handle, invite }, emailRedirectTo: home } })); if (error) return bad(/registered|exists/i.test(error.message) ? 'That email already has an account. Log in instead.' : /password/i.test(error.message) ? 'Pick a stronger password.' : /email/i.test(error.message) && error.status !== 500 ? 'That email could not be used. Check it and try again.' : 'Your account was not created. Try again in a moment.');
      store.set('rw-new', '1'); $('a-pass').value = ''; if (data.session) await enter(data.session); else auth('sent', `Check ${email} for a link to finish signing up. If you already have an account, log in instead.`); }
    else if (authMode === 'login') { const { data, error } = await timed(sb.auth.signInWithPassword({ email, password })); if (error) return bad(/not confirmed/i.test(error.message) ? 'Open the link in your email first, then log in.' : /invalid/i.test(error.message) ? 'That email and password do not match.' : why(error)); $('a-pass').value = ''; await enter(data.session); }
    else if (authMode === 'forgot') { const { error } = await timed(sb.auth.resetPasswordForEmail(email, { redirectTo: home })); if (error) return bad('That did not send. Try again in a few minutes, or ask James.'); auth('sent', `If ${email} has an account, a link is on its way.`); }
    else { const { error } = await timed(sb.auth.updateUser({ password })); if (error) return bad(/different/i.test(error.message) ? 'Pick a password you have not used before.' : why(error)); $('a-pass').value = ''; const { data } = await sb.auth.getSession(); await enter(data.session); toast('Password saved.'); }
  } catch (x) { bad(why(x)); } finally { busy = false; $('a-go').disabled = false; } };
const enter = async (session) => { uid = session.user.id; try { await loadMe(); } catch (e) { if (gate(e)) return; show('auth'); auth('login', why(e)); return; } const first = store.get('rw-new'); store.set('rw-new', null); if (location.search) history.replaceState(null, '', home + location.hash); if (first && !me.owner) go('welcome'); else route(); };
const clear = () => { me = uid = person = feed = null; posts.clear(); links.clear(); comments = {}; drafts = {}; draft = blank(); store.set('rw-draft', null); };
const leave = async (msg) => { try { await sb.auth.signOut({ scope: 'local' }); } catch {} all('dialog[open]').forEach((d) => d.close()); clear(); history.replaceState(null, '', home); auth('login', msg); };
const drawWelcome = async () => { const b = $('b-welcome'); b.innerHTML = LOADING; await run(async () => { const f = await rpc('friends_list'), host = await rpc('person', { p_handle: f.top8[0]?.handle || f.friends[0]?.handle }), o = f.friends.filter((x) => x.handle !== host.handle);
  b.innerHTML = `<div><h1 class="h">You're in, ${esc(me.name.split(' ')[0])}.</h1><p class="lead">And you already have ${o.length ? 'friends' : 'a friend'}.</p></div><div class="first"><h2>Your first friend</h2><div>${face(host, 96)}<div><b>${esc(host.name)}</b><br><small>@${esc(host.handle)}</small><p>He made Rewind, so he starts on everyone's list and can see your posts. You can take him off any time.</p></div></div></div>${o.length ? `<div>${o.map((x) => row(x, '<small>Invited you</small>')).join('')}</div>` : ''}<div class="ppad flat"><h2>Your Top 8</h2><div class="top8"><span class="open full"><span class="tile" style="background:#2347d9">${host.photo ? img(host.photo) : esc(host.name[0])}</span>${esc(host.name.split(' ')[0])}</span>${'<span class="open"><span class="tile"></span>Open</span>'.repeat(7)}</div></div><button class="btn on big" data-go="add">Find my friends</button><button class="btn big" data-go="feed">Go to my feed</button>`; hydrate(); }, () => go('feed')); };

/* ---- new post ---- */
const keepDraft = () => store.set('rw-draft', JSON.stringify(draft));
const flip = (i, on) => { $(i).setAttribute('aria-checked', !!on); $(i + '-note').textContent = on ? "Friends can tap I'm in on your post." : 'For meetups, drives, and plans.'; };
const count = () => { $('left').textContent = 140 - draft.text.length + ' characters left'; };
const drawNew = () => { $('t').value = draft.text; count(); flip('j', draft.join); $('ask').textContent = draft.kind === 'poll' ? 'Ask a question' : 'What are you up to?'; all('[data-kind]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.kind === draft.kind)); $('c-photo').hidden = draft.kind !== 'photo'; $('c-poll').hidden = draft.kind !== 'poll';
  $('choices').innerHTML = draft.choices.map((c, i) => `<input type="text" id="ch${i}" maxlength="25" aria-label="Choice ${i + 1}" placeholder="Choice ${i + 1}" value="${esc(c)}">`).join(''); $('more').hidden = draft.choices.length > 3; all('[data-days]').forEach((b) => b.setAttribute('aria-pressed', +b.dataset.days === draft.days));
  $('filters').innerHTML = Object.keys(FILTERS).map((f) => `<button type="button" class="btn" style="padding:0" data-filter="${esc(f)}" aria-pressed="${f === draft.filter}">${esc(f)}</button>`).join(''); $('prev').hidden = !photo; $('pick').hidden = !!photo; $('pimg').style.filter = filt(draft.filter); if (photo) { if ($('pimg').src !== photo.url) $('pimg').src = photo.url; } else $('pimg').removeAttribute('src'); };
const setPhoto = (p) => { if (photo) URL.revokeObjectURL(photo.url); if (upPath) { drop(upPath); upPath = null; } photo = p; $('file').value = ''; };
$('t').oninput = (e) => { draft.text = e.target.value; count(); err('err'); keepDraft(); };
$('choices').oninput = (e) => { draft.choices[+e.target.id.slice(2)] = e.target.value; err('err'); keepDraft(); };
$('more').onclick = () => { draft.choices.push(''); drawNew(); $('ch' + (draft.choices.length - 1)).focus(); };
$('j').onclick = () => { draft.join = !draft.join; flip('j', draft.join); keepDraft(); };
$('xj').onclick = () => flip('xj', $('xj').getAttribute('aria-checked') !== 'true');
$('nophoto').onclick = () => { setPhoto(null); drawNew(); };
$('file').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; err('err'); $('pick').textContent = 'Opening photo…'; try { const p = await shrink(f, 1600); p.url = URL.createObjectURL(p.blob); setPhoto(p); } catch (x) { err('err', why(x)); } $('pick').textContent = 'Choose a photo'; drawNew(); };
$('f').onsubmit = async (e) => { e.preventDefault(); if (sending) return; const d = { ...draft }, text = d.text.trim(), options = d.choices.map((c) => c.trim()).filter(Boolean);
  if (d.kind === 'photo' && !photo) return err('err', 'Choose a photo, or switch to Just text.'); if (d.kind === 'poll' && (!text || options.length < 2)) return err('err', SAY.BAD_POLL); if (d.kind === 'text' && !text) return err('err', SAY.EMPTY);
  err('err'); sending = true; $('send').disabled = true; $('send').textContent = 'Posting';
  try { newId = newId || crypto.randomUUID(); if (d.kind === 'photo' && !upPath) upPath = await upload('p', photo.blob);
    await timed(rpc('new_post', { p: { id: newId, kind: d.kind, text, filter: d.filter, invite: d.join, ...(d.kind === 'photo' && { photo: upPath, w: photo.w, h: photo.h }), ...(d.kind === 'poll' && { options, days: d.days }) } }));
    upPath = newId = null; setPhoto(null); draft = blank(); keepDraft(); go('feed'); } catch (x) { if (!gate(x)) err('err', why(x)); } finally { sending = false; $('send').disabled = false; $('send').textContent = 'Post'; } };

/* ---- profile ---- */
const FIELDS = ['name', 'handle', 'city', 'tagline', 'interests', 'music', 'mood'];
const drawThemes = () => all('[data-theme-pick]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.themePick === edit.theme));
const openEdit = () => { edit = { theme: me.theme }; for (const k of FIELDS) $('e-' + k).value = me[k] || ''; $('e-photo').value = $('e-banner').value = ''; $('e-files').textContent = ''; err('e-err'); drawThemes(); $('d-edit').showModal(); };
$('e-photo').onchange = $('e-banner').onchange = () => { $('e-files').textContent = [$('e-photo').files[0] && 'New photo ready.', $('e-banner').files[0] && 'New banner ready.'].filter(Boolean).join(' ') + ' Tap Save to use it.'; };
$('e-acct').onclick = () => { $('d-edit').close(); go('account'); };
$('ef').onsubmit = async (e) => { e.preventDefault(); const b = $('e-save'); if (b.disabled) return; const p = { theme: edit.theme, photo: me.photo, banner: me.banner }; for (const k of FIELDS) p[k] = $('e-' + k).value.trim(); p.handle = p.handle.replace(/^@+/, '').toLowerCase(); if (!p.name) return err('e-err', 'Your name cannot be blank.');
  err('e-err'); b.disabled = true; b.textContent = 'Saving'; const old = [], fresh = []; try { for (const k of ['photo', 'banner']) { const f = $('e-' + k).files[0]; if (!f) continue; const path = await upload('a', (await shrink(f, k === 'photo' ? 600 : 1400)).blob); fresh.push(path); if (me[k]) old.push(me[k]); p[k] = path; }
    me = await timed(rpc('save_profile', { p })); old.forEach(drop); $('d-edit').close(); toast('Profile saved.'); person = null; location.hash.slice(1) === 'me' ? route() : go('me'); } catch (x) { if (x?.code !== 'slow') fresh.forEach(drop); if (!gate(x)) err('e-err', why(x)); } finally { b.disabled = false; b.textContent = 'Save'; } };

/* ---- friends ---- */
const link = () => home + '?i=' + me.invite;
const drawWaiting = async () => { const f = await rpc('friends_list'); $('waiting').innerHTML = f.asked.length ? '<h2>Waiting on an answer</h2>' + f.asked.map((p) => row(p, `<button class="btn" data-cancel="${esc(p.handle)}">Cancel</button>`)).join('') : ''; hydrate(); };
let qt, qn = 0; const search = async () => { const q = $('q').value.trim(), n = ++qn; if (q.replace(/^@/, '').length < 2) { $('found').innerHTML = ''; return; } await run(async () => { const l = await rpc('find_people', { p_q: q }); if (n !== qn) return; const R = { none: 'Add', asked: 'Asked', asking: 'Accept', friends: 'Friends' };
  $('found').innerHTML = l.map((p) => row(p, `<button class="btn ${['none', 'asking'].includes(p.relation) ? 'on' : ''}" ${['none', 'asking'].includes(p.relation) ? `data-ask="${esc(p.handle)}"` : 'disabled'}>${R[p.relation]}</button>`)).join('') + (q.startsWith('@') ? (l.length ? '' : '<p>No one has that handle.</p>') : `<div class="prow"><span class="who2"><span class="sq plus" aria-hidden="true">+</span><span><b>${esc(q)}</b><br><small>Not on Rewind? Add the name anyway.</small></span></span><button class="btn on" id="add-name">Add</button></div>`); hydrate(); }); };
$('q').oninput = () => { clearTimeout(qt); qt = setTimeout(search, 300); };
// Codes are drawn on the phone itself, so the invite link never goes to another service.
const qrOf = (text) => { const q = qrcode(0, 'M'); q.addData(text); q.make(); return q; };
const qrHTML = () => { const q = qrOf(link()), n = q.getModuleCount(); let d = ''; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`; return `<svg viewBox="-3 -3 ${n + 6} ${n + 6}" role="img" aria-label="Your invite QR code" shape-rendering="crispEdges"><path d="${d}" fill="#11151c"/></svg><b>@${esc(me.handle)}</b>`; };
const qrFile = async () => { const c = document.createElement('canvas'), g = c.getContext('2d'), q = qrOf(link()), n = q.getModuleCount(), s = Math.floor(860 / n), o = Math.round((1080 - s * n) / 2); c.width = 1080; c.height = 1350;
  g.fillStyle = '#2347d9'; g.fillRect(0, 0, 1080, 1350); g.fillStyle = '#fff'; g.font = '800 96px Figtree, sans-serif'; g.fillText('rewind', 60, 140); g.beginPath(); g.roundRect(60, 200, 960, 960, 56); g.fill();
  g.textAlign = 'center'; g.font = '700 50px Figtree, sans-serif'; g.fillText(`Scan to join @${me.handle}`, 540, 1270); g.fillStyle = '#11151c'; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) g.fillRect(o + x * s, 140 + o + y * s, s, s);
  return new File([await new Promise((r) => c.toBlob(r, 'image/png'))], 'rewind-invite.png', { type: 'image/png' }); };
$('share').onclick = async () => { try { const f = await qrFile(); if (navigator.canShare?.({ files: [f] })) return await navigator.share({ files: [f] }); const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 9000); toast('QR code saved.'); } catch (e) { if (e.name !== 'AbortError') toast('That did not work. Try Copy link.'); } };
$('copy').onclick = async () => { $('link').value = link(); try { await navigator.clipboard.writeText(link()); $('copy').textContent = 'Copied'; } catch { $('link').hidden = false; $('link').select(); toast('Press and hold the link to copy it.'); } };
const setTop = (l) => rpc('set_top8', { p_handles: l });
const report = (args, what) => { $('r-h').textContent = `Report ${what}`; $('r-why').value = ''; $('rf').onsubmit = (e) => { e.preventDefault(); const t = $('r-why').value.trim(); if (!t) return; $('d-report').close(); run(async () => { await rpc('report', { p_reason: t, ...args }); toast('Report sent to James.'); }); }; $('d-report').showModal(); };
let topList = []; const drawTop = () => { const f = person.friends.friends, on = topList.map((h) => f.find((x) => x.handle === h)).filter(Boolean), off = f.filter((x) => !topList.includes(x.handle)); $('t-list').innerHTML = on.map((p, i) => `<div class="prow"><span class="who2">${face(p, 44)}<b>${i + 1}. ${esc(p.name)}</b></span><button class="btn" data-up="${i}" aria-label="Move ${esc(p.name)} up"${i ? '' : ' disabled'}>↑</button><button class="btn" data-out="${esc(p.handle)}">Out</button></div>`).join('') + (off.length ? '<h2 style="margin-top:14px">Everyone else</h2>' + off.map((p) => `<div class="prow"><span class="who2">${face(p, 44)}<b>${esc(p.name)}</b></span><button class="btn on" data-in="${esc(p.handle)}"${on.length > 7 ? ' disabled' : ''}>In</button></div>`).join('') : ''); hydrate(); };
$('t-list').onclick = (e) => { const d = e.target.closest('button')?.dataset; if (!d) return; if (d.up) { const i = +d.up; [topList[i - 1], topList[i]] = [topList[i], topList[i - 1]]; } if (d.out) topList = topList.filter((h) => h !== d.out); if (d.in) topList.push(d.in); drawTop(); };
$('t-save').onclick = () => run(async () => { await setTop(topList); $('d-top').close(); await loadPerson(me.handle); });

/* ---- account and reports ---- */
const drawAccount = async () => { const f = await rpc('friends_list'); $('b-account').innerHTML = `<div class="soft"><h2>Your QR code</h2><p>Invite as many people as you like. Anyone who joins with it becomes your friend.</p><div class="qr">${qrHTML()}</div><button class="btn" id="new-link">Make a new code</button><p class="hint" style="padding:6px 0 0">A new one turns off your old QR code and link.</p></div>
${me.owner ? `<div class="card sw"><div><b>Invite only</b><p>${me.invite_only ? 'People need an invite to join.' : 'Anyone can join.'}</p></div><button role="switch" id="inv-only" aria-checked="${me.invite_only}" aria-label="Invite only"><i></i></button></div>` : ''}
${installed() ? '' : '<div class="card sw"><div><b>Rewind app</b><p>Put Rewind on your home screen.</p></div><button class="btn on" data-install>Install</button></div>'}
<div><h2>Blocked people</h2>${f.blocked.length ? f.blocked.map((p) => `<div class="prow"><span class="who2">${face(p, 44)}<b>${esc(p.name)}</b></span><button class="btn" data-unblock="${esc(p.handle)}">Unblock</button></div>`).join('') : '<p>No one.</p>'}</div>
<button class="btn big" id="logout">Log out</button><p><a href="privacy.html">Privacy</a></p>${me.owner ? '' : '<button class="plain" id="del-me" style="color:#b3203c;justify-self:start;padding:0">Delete my account</button>'}`; hydrate(); };
const drawReports = async () => { const l = await rpc('reports_list'); $('b-reports').innerHTML = l.length ? l.map((r) => `<article class="rep" data-r="${esc(r.id)}"><p><b>${esc(r.from?.name || 'Someone')}</b> reported <b>${esc(r.about?.name)}</b> (@${esc(r.about?.handle)}), ${ago(r.at)}</p><p class="q">${esc(r.reason)}</p>${r.comment != null ? `<p>Comment: ${esc(r.comment)}</p>` : r.has_post ? `<p>Post: ${esc(r.post || 'Photo with no words')}</p>${r.photo ? `<div class="pic" style="aspect-ratio:1.5">${img(r.photo, 'Reported photo')}</div>` : ''}` : '<p>About their whole account.</p>'}<div class="end"><button class="btn" data-settle="none">Leave it up</button>${r.has_post || r.comment != null ? '<button class="btn" data-settle="remove">Take it down</button>' : ''}<button class="btn bad" data-settle="ban">Remove person</button></div></article>`).join('') : '<p class="empty"><b>All clear</b>No reports to look at.</p>'; hydrate(); };
const deleteMe = async () => { for (const k of ['a', 'p']) for (let i = 0; i < 6; i++) { const { data } = await sb.storage.from('photos').list(`${k}/${uid}`, { limit: 100 }); if (!data?.length) break; const { error } = await sb.storage.from('photos').remove(data.map((f) => `${k}/${uid}/${f.name}`)); if (error) throw error; } await rpc('delete_account'); await leave('Your account and everything in it is gone.'); };

/* ---- taps ---- */
const flipPost = (p, key, n, what) => { const on = !p[key]; p[key] = on; if (n) p[n] += on ? 1 : -1; draw(true); run(() => rpc('tap', { p_what: what, p_post: p.id, p_on: on }), () => { p[key] = !on; if (n) p[n] += on ? -1 : 1; draw(true); }); };
const removePost = (id) => { posts.delete(id); if (feed) feed = feed.filter((x) => x.id !== id); if (person?.posts) person.posts = person.posts.filter((x) => x.id !== id); };
const editPost = (p) => { editId = p.id; $('x-text').value = p.text; flip('xj', p.invite); $('d-post').showModal(); };
$('x-save').onclick = () => { const p = posts.get(editId), text = $('x-text').value.trim(), inv = $('xj').getAttribute('aria-checked') === 'true'; if (!p) return $('d-post').close(); if (!text && p.kind !== 'photo') return $('x-text').focus(); $('d-post').close(); run(async () => { await rpc('edit_post', { p_post: p.id, p_text: text, p_invite: inv }); Object.assign(p, { text, invite: inv, joiners: p.joiners || [] }); draw(true); }); };
$('x-del').onclick = () => { const p = posts.get(editId); $('d-post').close(); if (p) ask('Delete this post?', 'The post, its comments, and its likes will be gone for good.', () => run(async () => { await rpc('delete_post', { p_post: p.id }); drop(p.photo); removePost(p.id); draw(true); })); };
const relTap = (r, h) => { const again = () => loadPerson(h).then(loadMe).then(() => draw()); if (r === 'none') return run(async () => { await rpc('ask_friend', { p_handle: h }); toast('Asked. Their page opens up when they accept.'); await again(); }); if (r === 'asking') return run(async () => { await rpc('answer_friend', { p_handle: h, p_yes: true }); feed = null; await again(); }); if (r === 'asked') return ask('Cancel your request?', 'You can ask again later.', () => run(async () => { await rpc('unfriend', { p_handle: h }); await again(); }), 'Cancel request'); personMenu(); };
const personMenu = () => { const p = person.p, h = p.handle, again = () => { feed = null; return loadPerson(h); }; menu(p.name, [...(p.relation === 'friends' ? [[p.i_follow ? 'Hide their posts from my feed' : 'Show their posts in my feed', () => run(async () => { await rpc('set_follow', { p_handle: h, p_on: !p.i_follow }); toast(p.i_follow ? 'Their posts are out of your feed.' : 'Their posts are in your feed.'); await again(); })], ['Remove friend', () => ask(`Remove ${p.name}?`, "You won't see each other's posts any more. They aren't told.", () => run(async () => { await rpc('unfriend', { p_handle: h }); await again(); }), 'Remove')]] : []), ['Report', () => report({ p_handle: h }, p.name)], ['Block', () => ask(`Block ${p.name}?`, "You won't see each other anywhere on Rewind. They aren't told.", () => run(async () => { await rpc('block', { p_handle: h }); person = feed = null; posts.clear(); go('feed'); toast('Blocked.'); }), 'Block')]]); };
document.addEventListener('click', (e) => { const t = e.target.closest('button'); if (!t || t.disabled) return; const d = t.dataset;
  if (d.go) return go(d.go); if ('close' in d) return t.closest('dialog').close(); if (d.auth) return auth(d.auth); if (d.u) return go(d.u === me.handle ? 'me' : 'u-' + d.u);
  if (d.tab) { tab = d.tab; draw(true); return run(() => loadPerson(person.h)); }
  if (d.kind) { draft.kind = d.kind; err('err'); keepDraft(); return drawNew(); } if (d.days) { draft.days = +d.days; keepDraft(); return drawNew(); } if (d.filter) { draft.filter = d.filter; keepDraft(); return drawNew(); }
  if (d.themePick) { edit.theme = d.themePick; return drawThemes(); } if (d.rel) return relTap(d.rel, person.h); if ('more' in d) return personMenu();
  if (d.yes || d.no) return run(async () => { await rpc('answer_friend', { p_handle: d.yes || d.no, p_yes: !!d.yes }); feed = null; await refresh(); }); if (d.cancel) return run(async () => { await rpc('unfriend', { p_handle: d.cancel }); await drawWaiting(); });
  if (d.ask) return run(async () => { t.disabled = true; const r = await rpc('ask_friend', { p_handle: d.ask }); t.textContent = r === 'friends' ? 'Friends' : 'Asked'; t.classList.remove('on'); feed = null; await drawWaiting(); }, () => { t.disabled = false; });
  if (d.unname) return run(async () => { await rpc('remove_name', { p_id: d.unname }); await loadPerson(me.handle); }); if (d.unblock) return run(async () => { await rpc('unblock', { p_handle: d.unblock }); await drawAccount(); });
  if (d.settle) { const id = t.closest('.rep').dataset.r, act = () => run(async () => { await rpc('settle_report', { p_id: id, p_action: d.settle }); await loadMe(); feed = null; await drawReports(); }); return d.settle === 'none' ? act() : ask(d.settle === 'ban' ? 'Remove this person from Rewind?' : 'Take this down?', d.settle === 'ban' ? 'They will be locked out and their posts hidden.' : 'It will be gone for good.', act, d.settle === 'ban' ? 'Remove' : 'Take down'); }
  if (d.view) { const g = person.gallery[+d.view]; $('w-img').src = src(g.photo); $('w-img').style.filter = filt(g.filter); $('w-img').alt = g.text || 'Photo'; $('w-text').textContent = g.text; return $('d-view').showModal(); }
  if (t.id === 'edit') return openEdit(); if (t.id === 'back') return history.length > 1 ? history.back() : go('feed');
  if (t.id === 'older') return run(async () => { t.disabled = true; await loadFeed(true); draw(true); }, () => { t.disabled = false; }); if (t.id === 'older-p') return run(() => { t.disabled = true; return loadPerson(person.h, true); }, () => { t.disabled = false; });
  if (t.id === 'top-edit') { topList = person.friends.top8.map((x) => x.handle); drawTop(); return $('d-top').showModal(); }
  if (t.id === 'p-top8') return run(async () => { const f = await rpc('friends_list'), l = f.top8.map((x) => x.handle); if (!person.p.in_top8 && l.length > 7) return toast(SAY.TOP8_FULL); await setTop(person.p.in_top8 ? l.filter((h) => h !== person.h) : [...l, person.h]); await loadPerson(person.h); });
  if (t.id === 'add-name') return run(async () => { t.disabled = true; await rpc('add_name', { p_name: $('q').value.trim() }); t.textContent = 'Added'; }, () => { t.disabled = false; });
  if (t.id === 'new-link') return run(async () => { me.invite = await rpc('new_invite'); await drawAccount(); toast('New QR code ready.'); }); if (t.id === 'inv-only') return run(async () => { await rpc('set_invite_only', { p_on: !me.invite_only }); await loadMe(); await drawAccount(); });
  if (t.id === 'logout') return leave(); if (t.id === 'del-me') return ask('Delete your account?', 'Your page, posts, photos, comments, and friends will be gone for good.', () => run(deleteMe), 'Delete everything');
  const p = posts.get(t.closest('.post')?.dataset.id); if (!p || !d.act) return;
  if (d.act === 'comments') { open = open === p.id ? null : p.id; draw(true); if (open) run(async () => { await loadComments(p.id); draw(); }); }
  if (d.act === 'like') flipPost(p, 'liked', 'likes', 'likes'); if (d.act === 'repost') { flipPost(p, 'reposted', 'reposts', 'reposts'); if (p.reposted) toast('Reposted to your friends.'); } if (d.act === 'join') flipPost(p, 'joined', null, 'joins');
  if (d.act === 'vote' && p.vote !== +d.i) { const was = p.vote, i = +d.i; if (was !== null) p.votes[was]--; p.votes[i]++; p.vote = i; draw(true); run(() => rpc('vote', { p_post: p.id, p_choice: i }), () => { p.votes[i]--; if (was !== null) p.votes[was]++; p.vote = was; draw(true); }); }
  if (d.act === 'menu') p.mine ? editPost(p) : menu(p.author.name + "'s post", [['Report this post', () => report({ p_post: p.id }, 'this post')], [`See ${p.author.name}'s page`, () => go('u-' + p.author.handle)]]);
  if (d.act === 'uncomment') ask('Delete this comment?', 'It will be gone for good.', () => run(async () => { await rpc('delete_comment', { p_comment: d.c }); await loadComments(p.id); draw(true); })); if (d.act === 'flag') report({ p_comment: d.c }, 'this comment'); });
document.addEventListener('click', (e) => { if (e.target.closest('[data-install]')) installNow(); if (e.target.closest('[data-later]')) { store.set('rw-app', 'no'); draw(); toast('You can install it later from Account.'); } });
document.addEventListener('input', (e) => { const id = e.target.closest('.post')?.dataset.id; if (id) drafts[id] = e.target.value; });
document.addEventListener('submit', (e) => { if (e.target.dataset.form !== 'comment') return; e.preventDefault(); const id = e.target.closest('.post').dataset.id, text = (drafts[id] || '').trim(), b = e.target.querySelector('button'); if (!text || b.disabled) return; b.disabled = true; run(async () => { await rpc('add_comment', { p_post: id, p_text: text }); drafts[id] = ''; await loadComments(id); draw(true); }, () => { b.disabled = false; }); });
document.addEventListener('focusout', () => setTimeout(() => { if (pending && me) draw(); }, 150));
document.addEventListener('error', (e) => { const i = e.target; if (i.tagName !== 'IMG' || !i.dataset?.p) return; links.delete(i.dataset.p); if (i.dataset.again) gone(i); else { i.dataset.again = '1'; i.removeAttribute('src'); hydrate(); } }, true);
const idle = () => me && !document.hidden && !document.querySelector('dialog[open]') && !busy && ['feed', 'person'].includes(view) && !document.activeElement?.closest?.('.post input');
setInterval(() => { if (idle()) refresh().catch(gate); }, 60000); document.addEventListener('visibilitychange', () => { if (idle()) refresh().catch(gate); });

/* ---- start ---- */
(async () => {
  const i = new URLSearchParams(location.search).get('i'); if (i && /^[a-f0-9]{32}$/.test(i)) { invite = i; store.set('rw-invite', i); } else invite = store.get('rw-invite');
  try { draft = { ...blank(), ...JSON.parse(store.get('rw-draft') || '{}') }; if (!Array.isArray(draft.choices) || draft.choices.length < 2) draft.choices = ['', '']; } catch {}
  if (!cfg.url || !cfg.key || !window.supabase) { $('boot').innerHTML = '<b>Rewind is not connected yet</b>The site is here, but its accounts have not been set up.'; return; }
  const q = new URLSearchParams(location.hash.slice(1)), recover = q.get('type') === 'recovery', bad = q.get('error_description'), token = q.has('access_token');
  sb = window.supabase.createClient(cfg.url, cfg.key, { auth: { storageKey: 'rewind-auth', flowType: 'implicit' } });
  let s = null; try { s = (await sb.auth.getSession()).data.session; } catch {} if (token || bad) history.replaceState(null, '', home + location.search);
  sb.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_OUT' && me) setTimeout(() => leave('You are logged out.'), 0); });
  if (bad) return auth('login', 'That link has expired. Log in, or ask for a new one.'); if (s && recover) { uid = s.user.id; return auth('reset'); }
  if (s) return enter(s); auth(invite ? 'signup' : 'login');
})();
}
