import {make} from './db.mjs';const{db,as,signup}=await make();let n=0,bad=0;
const ok=(name,v)=>{n++;if(!v){bad++;console.log('FAIL',name)}};
const call=async(u,f,args={})=>{const k=Object.keys(args);return(await as(u,`select public.${f}(${k.map((x,i)=>`${x} => $${i+1}`).join(',')}) as r`,k.map(x=>args[x]&&typeof args[x]=='object'&&!Array.isArray(args[x])?JSON.stringify(args[x]):args[x])))[0].r};
const no=async(name,p,code)=>{try{const r=await p;ok(name+' (was allowed: '+JSON.stringify(r)+')',false)}catch(e){ok(name+' -> '+e.message,!code||e.message.includes(code))}};
const J=await signup('j@x','p',{name:'James',handle:'James'});
ok('first is owner',(await call(J,'me')).owner);
const jInv=(await call(J,'me')).invite;
ok('invite needed',await call(null,'check_signup',{p_handle:'maya',p_invite:null})==='invite');ok('taken',await call(null,'check_signup',{p_handle:'@JAMES',p_invite:jInv})==='taken');ok('bad',await call(null,'check_signup',{p_handle:'a b',p_invite:jInv})==='bad_handle');
await no('sign up without invite',signup('z@x','p',{name:'Z',handle:'zed'}),'INVITE');
const M=await signup('m@x','p',{name:'Maya',handle:'maya',invite:jInv});const mInv=(await call(M,'me')).invite;
const D=await signup('d@x','p',{name:'Dre',handle:'dre',invite:mInv}); // Maya's friend
await call(J,'set_invite_only',{p_on:false});const S=await signup('s@x','p',{name:'Stranger',handle:'stran'});await call(J,'set_invite_only',{p_on:true});
let f=await call(S,'friends_list');ok('James is first friend',f.friends.length===1&&f.friends[0].handle==='james'&&f.top8[0].handle==='james');
f=await call(D,'friends_list');ok('invited friend added',f.friends.map(x=>x.handle).join()==='james,maya');
const post=(u,o)=>call(u,'new_post',{p:{kind:'text',text:'hi',...o}});const ids=async u=>(await call(u,'feed')).map(p=>p.id);
const pS=await post(S,{text:'from stranger'}),pD=await post(D,{text:'from dre',invite:true}),pM=await post(M,{text:'q?',kind:'poll',options:['a','b'],days:1}),pJ=await post(J,{text:'welcome'});
ok('owner feed hides strangers',!(await ids(J)).includes(pS.id));ok('owner feed hides dre, shows maya',!(await ids(J)).includes(pD.id)&&(await ids(J)).includes(pM.id));
await call(J,'set_follow',{p_handle:'stran',p_on:true});ok('owner can follow',(await ids(J)).includes(pS.id));
ok('everyone sees james',(await ids(S)).includes(pJ.id));ok('stranger sees neither',!(await ids(S)).some(i=>[pD.id,pM.id].includes(i)));
await no('comment unseen',call(S,'add_comment',{p_post:pD.id,p_text:'x'}),'NOT_FOUND');await no('read comments unseen',call(S,'get_comments',{p_post:pD.id}),'NOT_FOUND');await no('like unseen',call(S,'tap',{p_what:'likes',p_post:pD.id,p_on:true}),'NOT_FOUND');await no('vote unseen',call(S,'vote',{p_post:pM.id,p_choice:0}),'NOT_FOUND');
ok('unfriended profile is thin',(await call(S,'person',{p_handle:'dre'})).city===undefined);ok('no posts from non-friend',(await call(S,'user_posts',{p_handle:'dre'})).length===0);
await call(M,'vote',{p_post:pM.id,p_choice:1});await call(D,'vote',{p_post:pM.id,p_choice:1});await call(D,'vote',{p_post:pM.id,p_choice:0});let x=(await call(M,'feed')).find(p=>p.id===pM.id);ok('votes',x.votes.join()==='1,1'&&x.vote===1);await no('bad choice',call(M,'vote',{p_post:pM.id,p_choice:5}));
await call(M,'tap',{p_what:'joins',p_post:pD.id,p_on:true});x=(await call(D,'feed')).find(p=>p.id===pD.id);ok('joiners',x.joiners[0].handle==='maya'&&!x.joined);await no('join non-invite',call(M,'tap',{p_what:'joins',p_post:pJ.id,p_on:true}));await no('sql in tap',call(M,'tap',{p_what:'profiles',p_post:pJ.id,p_on:false}));
// repost: James (friend of all) shares Dre's post to Stranger
await call(J,'tap',{p_what:'reposts',p_post:pD.id,p_on:true});x=(await call(S,'feed')).find(p=>p.id===pD.id);ok('repost reaches friends of reposter',x?.via.handle==='james');ok('no double for direct friend',(await ids(M)).filter(i=>i===pD.id).length===1);
await call(S,'add_comment',{p_post:pD.id,p_text:'nice'});await no('edit others',call(S,'edit_post',{p_post:pD.id,p_text:'x',p_invite:false}),'NOT_FOUND');await call(S,'delete_post',{p_post:pD.id});ok('cannot delete others',(await ids(D)).includes(pD.id));
let c=await call(D,'get_comments',{p_post:pD.id});ok('author can delete comment',c[0].can_delete);await call(M,'delete_comment',{p_comment:c[0].id});ok('third party cannot',(await call(D,'get_comments',{p_post:pD.id})).length===1);
for(let i=0;i<30;i++)await signup(`g${i}@x`,'p',{name:'G',handle:'guest'+i,invite:mInv});ok('30 people on one link',(await call(M,'friends_list')).friends.length>=30);await call(M,'new_invite');await no('old link off',signup('old@x','p',{name:'O',handle:'oldy',invite:mInv}),'INVITE');
// requests
ok('ask',await call(S,'ask_friend',{p_handle:'dre'})==='asked');ok('asker cannot self-accept',(await call(S,'answer_friend',{p_handle:'dre',p_yes:true}),(await call(S,'person',{p_handle:'dre'})).relation)==='asked');ok('pending is not friends',(await call(S,'user_posts',{p_handle:'dre'})).length===0);
await call(D,'answer_friend',{p_handle:'stran',p_yes:true});ok('accepted',(await call(S,'person',{p_handle:'dre'})).relation==='friends');
await call(S,'set_top8',{p_handles:['dre','maya','james']});ok('top8 friends only, in order',(await call(S,'friends_list')).top8.map(t=>t.handle).join()==='dre,james');
// photos
const p1=`p/${D}/aaaaaaaaaa-1.jpg`;await as(D,`insert into storage.objects(bucket_id,name) values('photos',$1)`,[p1]);await no('upload to another folder',as(S,`insert into storage.objects(bucket_id,name) values('photos',$1)`,[`p/${D}/bbbbbbbbbb-1.jpg`]));await no('anon upload',as(null,`insert into storage.objects(bucket_id,name) values('photos',$1)`,[`p/${D}/cccccccccc-1.jpg`]));
const see=async u=>(await as(u,`select name from storage.objects where name=$1`,[p1])).length===1;ok('unposted photo private',!await see(M));await no('claim others photo',post(S,{kind:'photo',photo:p1}),'BAD_PHOTO');await post(D,{kind:'photo',photo:p1,w:10,h:10,text:''});
ok('friends see photo',await see(M)&&await see(S));const T=await signup('t@x','p',{name:'Ted',handle:'ted',invite:jInv});ok('non-friends do not',!await see(T));await as(S,`delete from storage.objects where name=$1`,[p1]);ok('cannot delete others photo',await see(D));
await no('steal avatar path',call(S,'save_profile',{p:{name:'S',handle:'stran',photo:`a/${D}/x.jpg`}}),'BAD_PHOTO');await no('take handle',call(S,'save_profile',{p:{name:'S',handle:'james'}}),'TAKEN');ok('cannot self-promote',(await call(S,'save_profile',{p:{name:'Stran',handle:'stran',is_owner:true,invites_left:999}})).owner===false);
// reports, block
await no('non-owner reports',call(S,'reports_list'),'NOT_FOUND');await no('non-owner settle',call(S,'settle_report',{p_id:pJ.id,p_action:'ban'}),'NOT_FOUND');await no('non-owner setting',call(S,'set_invite_only',{p_on:false}),'NOT_FOUND');
await call(S,'block',{p_handle:'dre'});ok('blocked posts gone, even reposted',!(await ids(S)).includes(pD.id)&&!await see(S));await no('blocked cannot find',call(D,'person',{p_handle:'stran'}),'NOT_FOUND');ok('blocked comment hidden',(await call(D,'get_comments',{p_post:pD.id})).length===0);ok('not in search',(await call(D,'find_people',{p_q:'stran'})).length===0);
await no('blocked ask',call(D,'ask_friend',{p_handle:'stran'}),'NOT_FOUND');await call(D,'unblock',{p_handle:'stran'});await no('cannot lift their block',call(D,'person',{p_handle:'stran'}),'NOT_FOUND');
await call(M,'report',{p_reason:'spam',p_post:pD.id});let r=await call(J,'reports_list');ok('report arrives',r.length===1&&r[0].about.handle==='dre');await call(J,'settle_report',{p_id:r[0].id,p_action:'ban'});await no('banned locked out',call(D,'me'),'BANNED');ok('banned posts gone',!(await ids(M)).includes(pD.id));
// raw access
for(const u of[null,S])for(const t of['profiles','posts','comments','friendships','reports','settings'])await no(`raw ${t}`,as(u,`select * from app.${t}`),'permission denied');
await no('helper direct',as(S,`select app.post_json('${pM.id}','${M}',null,now())`));for(const g of['me','feed','reports_list'])await no('anon '+g,call(null,g),'permission denied');await no('trigger helper',as(S,`select app.befriend('${S}','${M}',true,true)`));
// page colors and picture positions
const okj='aaaaaaaa-bbbb-cccc.jpg'.replace('.jpg','-dddd.jpg'),jp={name:'James',handle:'james',photo:`a/${J}/${okj}`,bg:'#0b1f4d',ink:'#ffffff',crop:{photo:{src:`o/${J}/${okj}`,x:.4,y:.6,z:1.5}}};
let jm=await call(J,'save_profile',{p:jp});ok('colors saved',jm.bg==='#0b1f4d'&&jm.ink==='#ffffff');ok('position saved',jm.crop.photo.src===`o/${J}/${okj}`&&jm.crop.photo.z===1.5);
await no('bad color',call(J,'save_profile',{p:{...jp,bg:'red;x'}}),'check');await no('someone else\'s full picture',call(J,'save_profile',{p:{...jp,crop:{photo:{src:`o/${M}/${okj}`,x:.5,y:.5,z:1}}}}),'BAD_PHOTO');
const jv=await call(M,'person',{p_handle:'james'});ok('friends see colors',jv.bg==='#0b1f4d');ok('friends never see where the full picture is',!('crop' in jv));
await as(J,`insert into storage.objects(bucket_id,name) values('photos',$1)`,[`o/${J}/${okj}`]);ok('owner opens full picture',(await as(J,'select name from storage.objects where name=$1',[`o/${J}/${okj}`])).length===1);ok('friend cannot open full picture',(await as(M,'select name from storage.objects where name=$1',[`o/${J}/${okj}`])).length===0);
jm=await call(J,'save_profile',{p:{name:'James',handle:'james',photo:jp.photo}});ok('an older page left open keeps colors',jm.bg==='#0b1f4d'&&jm.crop.photo.z===1.5);jm=await call(J,'save_profile',{p:{...jp,bg:null,ink:null}});ok('back to classic',jm.bg===null&&jm.ink===null);
// messages
{const id=()=>crypto.randomUUID(),i1=id();await call(M,'send_message',{p_handle:'james',p_text:' hi ',p_id:i1});await call(M,'send_message',{p_handle:'james',p_text:'hi',p_id:i1});
let c=await call(J,'chats');ok('chat arrives once, trimmed',c.length===1&&c[0].text==='hi'&&c[0].unread===1&&c[0].handle==='maya');ok('unread count',await call(J,'unread_messages')===1);let t=await call(M,'chat',{p_handle:'james'});ok('not seen yet',t.messages.length===1&&t.messages[0].seen===false);
t=await call(J,'chat',{p_handle:'maya'});ok('opened',t.can_send&&t.messages[0].mine===false);ok('opening clears unread',await call(J,'unread_messages')===0);ok('sender sees Seen',(await call(M,'chat',{p_handle:'james'})).messages[0].seen===true);
await no('stranger cannot message',call(S,'send_message',{p_handle:'maya',p_text:'x',p_id:id()}),'NOT_FRIENDS');await no('stranger cannot open',call(S,'chat',{p_handle:'maya'}),'NOT_FOUND');ok('third person sees none',(await call(S,'chats')).length===0);await no('table is closed',as(S,'select * from app.messages'),'permission denied');for(const f of['chats','unread_messages'])await no('anon '+f,call(null,f),'permission denied');
await no('empty message',call(M,'send_message',{p_handle:'james',p_text:'  ',p_id:id()}),'EMPTY');await no('no messaging yourself',call(M,'send_message',{p_handle:'maya',p_text:'x',p_id:id()}),'NOT_FRIENDS');await no('too long',call(M,'send_message',{p_handle:'james',p_text:'x'.repeat(1001),p_id:id()}),'check');
await call(J,'unsend_message',{p_id:i1});ok('cannot unsend theirs',(await call(M,'chat',{p_handle:'james'})).messages.length===1);await no('cannot report your own',call(M,'report_message',{p_id:i1,p_reason:'x'}),'NOT_FOUND');await no('outsider cannot report',call(S,'report_message',{p_id:i1,p_reason:'x'}),'NOT_FOUND');await call(J,'report_message',{p_id:i1,p_reason:'test'});ok('report carries the words',(await call(J,'reports_list')).some(r=>r.message==='hi'));
for(let i=0;i<52;i++)await call(J,'send_message',{p_handle:'maya',p_text:'m'+i,p_id:id()});t=await call(M,'chat',{p_handle:'james'});ok('50 at a time',t.messages.length===50&&t.messages[0].text==='m51');ok('older page',(await call(M,'chat',{p_handle:'james',p_before:t.messages[49].at})).messages.length===3);
await call(M,'unfriend',{p_handle:'james'});ok('ex friend keeps history, cannot send',(await call(M,'chat',{p_handle:'james'})).can_send===false);await no('ex friend blocked from sending',call(M,'send_message',{p_handle:'james',p_text:'x',p_id:id()}),'NOT_FRIENDS');
await call(M,'block',{p_handle:'james'});ok('block hides chat',(await call(M,'chats')).length===0&&(await call(J,'chats')).length===0);await no('blocked cannot open',call(J,'chat',{p_handle:'maya'}),'NOT_FOUND');await call(M,'unblock',{p_handle:'james'});await call(M,'ask_friend',{p_handle:'james'});await call(J,'answer_friend',{p_handle:'maya',p_yes:true});
await call(M,'unsend_message',{p_id:i1});ok('unsend own',!(await db.query('select 1 from app.messages where id=$1',[i1])).rows.length);}
// leaving
await call(S,'unfriend',{p_handle:'james'});ok('can remove James',(await call(S,'friends_list')).friends.length===0);await call(S,'delete_account');await no('gone',call(S,'me'),'NO_PROFILE');ok('data gone',(await db.query('select count(*)::int c from app.posts where author=$1',[S])).rows[0].c===0);await no('owner cannot vanish',call(J,'delete_account'),'OWNER');
for(let i=0;i<34;i++)await post(M,{text:'n'+i});let a=await call(M,'feed');ok('page size',a.length===30);const b2=await call(M,'feed',{p_before:a[29].sort});ok('next page no overlap',b2.length>0&&!b2.some(q=>a.find(w=>w.id===q.id)));
console.log(`${n-bad}/${n} checks passed`);process.exit(bad?1:0);
