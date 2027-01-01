import subprocess,time,urllib.request,urllib.error,os,mimetypes
from playwright.sync_api import sync_playwright
R=__import__('os').path.abspath(__file__).rsplit('/',2)[0]+'/';srv=subprocess.Popen(['node',R+'test/server.mjs'],stdout=open('/tmp/srv.log','w'),stderr=subprocess.STDOUT)
for _ in range(60):
    if 'ready' in open('/tmp/srv.log').read(): break
    time.sleep(.5)
CORS={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'*'}
def handle(route):
    q=route.request;u=q.url
    if u.startswith('https://demo.supabase.co'):
        if q.method=='OPTIONS': return route.fulfill(status=200,headers=CORS)
        rq=urllib.request.Request('http://localhost:9100'+u[24:],data=q.post_data_buffer,method=q.method,headers={k:v for k,v in q.headers.items() if k in('authorization','content-type','apikey')})
        try: r=urllib.request.urlopen(rq)
        except urllib.error.HTTPError as e: r=e
        return route.fulfill(status=r.status if hasattr(r,'status') else r.code,body=r.read(),headers={**CORS,'content-type':r.headers.get('content-type','application/json')})
    if u.startswith('https://rewind.test/'):
        p=u[20:].split('?')[0].split('#')[0] or 'index.html'
        if p=='config.js': return route.fulfill(body="window.REWIND={url:'https://demo.supabase.co',key:'sb_publishable_x'}",content_type='text/javascript')
        if not os.path.exists(R+p): return route.fulfill(status=404)
        return route.fulfill(body=open(R+p,'rb').read(),content_type=mimetypes.guess_type(p)[0] or 'text/plain')
    route.abort()
errs=[]
with sync_playwright() as pw:
    b=pw.chromium.launch()
    def phone(n):
        c=b.new_context(viewport={'width':390,'height':780},has_touch=True);c.add_init_script("try{localStorage.getItem('rw-look')||localStorage.setItem('rw-look','day')}catch{}");p=c.new_page();p.set_default_timeout(6000);p.route('**/*',handle)
        p.on('pageerror',lambda e:errs.append(n+': '+str(e)));p.on('console',lambda m:errs.append(n+': '+m.text) if m.type=='error' and 'ERR_FAILED' not in m.text else None);return p
    def signup(p,name,h,url='https://rewind.test/',code=''):
        p.goto(url+code);p.wait_for_selector('#v-auth:not([hidden])');p.click('[data-auth=signup]');p.fill('#a-name',name);p.fill('#a-handle','@'+h);p.fill('#a-email',h+'@example.com');p.fill('#a-pass','longpassword');p.check('#a-age')
    shot=lambda p,n:(p.wait_for_timeout(250),p.screenshot(path=f'/tmp/u_{n}.png'))
    J=phone('james');signup(J,'James','james');shot(J,'signup');J.click('#a-go');J.wait_for_selector('#v-feed:not([hidden])')
    J.click('nav [data-go=me]');J.click('#edit');J.fill('#e-tagline','Windows down, music up.');J.set_input_files('#e-photo','/tmp/t.jpg');J.wait_for_selector('#d-crop[open]');J.wait_for_timeout(200);J.click('#k-ok');J.wait_for_selector('#d-crop',state='hidden');J.click('#e-save');J.wait_for_selector('#d-edit',state='hidden');J.wait_for_timeout(300);shot(J,'me');J.click('.gear');J.wait_for_selector('#logout');print('gear opens Account: True');J.click('#v-account [data-go=me]');J.wait_for_selector('.gear')
    J.goto('https://rewind.test/#feed');J.click('#v-feed .ask');J.wait_for_selector('#v-new:not([hidden])');J.fill('#t',"Cars and coffee Sunday. Who's in?");J.click('#j');J.click('[data-kind=photo]');J.set_input_files('#file','/tmp/t.jpg');J.wait_for_selector('#prev:not([hidden])');J.click('#send');J.wait_for_selector('.post')
    J.click('nav [data-go=me]');J.click('#edit');J.wait_for_timeout(300);J.set_input_files('#e-banner','/tmp/t.jpg');J.wait_for_selector('#d-crop[open]');J.wait_for_timeout(300);J.fill('#k-z','2');J.evaluate("document.getElementById('k-z').dispatchEvent(new Event('input'))")
    bx=J.locator('#k-f').bounding_box();before=J.evaluate("document.getElementById('k-i').style.transform");J.mouse.move(bx['x']+150,bx['y']+50);J.mouse.down();J.mouse.move(bx['x']+60,bx['y']+30,steps=4);J.mouse.up();after=J.evaluate("document.getElementById('k-i').style.transform");print('drag moves banner:',before!=after);shot(J,'crop');J.click('#k-ok');J.wait_for_selector('#d-crop',state='hidden')
    J.click('[data-paint=bg]');J.click('[data-swatch="#0b1f4d"]');J.click('[data-paint=ink]');J.click('[data-swatch="#000000"]');shot(J,'colors');print('note:',J.inner_text('#c-note'));J.click('[data-swatch="#ffb454"]');J.click('#e-save');J.wait_for_selector('#d-edit',state='hidden');J.wait_for_timeout(500);shot(J,'mine')
    J.click('#edit');J.click('[data-adjust=banner]');J.wait_for_selector('#d-crop[open]');J.wait_for_timeout(400);print('adjust remembers zoom:',J.input_value('#k-z'));J.click('#k-no');J.wait_for_selector('#d-crop',state='hidden');J.click('#d-edit [data-paint=""]');J.click('#e-save');J.wait_for_selector('#d-edit',state='hidden')
    J.click('.gear');J.wait_for_selector('[data-look=night]');J.click('[data-look=night]');J.wait_for_timeout(300);print('night on:',J.evaluate("document.documentElement.className"));print('member count:',J.inner_text('.tally'));J.evaluate('scrollTo(0,420)');shot(J,'n_account')
    for h in('feed','me','friends','new','code','add'): J.click('nav [data-go=feed]') if h=='feed' else J.goto('https://rewind.test/#'+h);J.wait_for_timeout(500);shot(J,'n_'+h)
    J.goto('https://rewind.test/#me');J.click('#edit');J.wait_for_timeout(300);shot(J,'n_edit');J.click('#d-edit [data-close]');J.evaluate("DAY.pick('day')")
    J.goto('https://rewind.test/#feed');J.click('nav [data-go=code]');J.click('#copy');J.wait_for_timeout(200);code='?i='+J.evaluate("document.getElementById('link').value").split('?i=')[1]
    import cv2;scan=lambda f:cv2.QRCodeDetector().detectAndDecode(cv2.imread(f))[0]
    want=J.evaluate("document.getElementById('link').value");J.locator('#qr').screenshot(path='/tmp/u_qr.png');print('QR on page scans:',scan('/tmp/u_qr.png')==want)
    J.evaluate("navigator.canShare=()=>false")
    with J.expect_download() as d: J.click('#share')
    d.value.save_as('/tmp/u_qrfile.png');print('QR picture scans:',scan('/tmp/u_qrfile.png')==want);J.evaluate("scrollTo(0,0)");shot(J,'addqr')
    J.goto('https://rewind.test/#feed');J.wait_for_selector('.getapp');J.wait_for_timeout(300);print('home opens at top:',J.evaluate('scrollY')==0);shot(J,'getapp');J.click('.getapp [data-install]');J.wait_for_selector('#d-app[open]');shot(J,'how');J.click('#i-ok')
    J.evaluate("window.__p=0;const e=new Event('beforeinstallprompt');e.prompt=()=>{window.__p=1};e.userChoice=Promise.resolve({outcome:'accepted'});dispatchEvent(e)");J.click('.getapp [data-install]');J.wait_for_timeout(200);print('install prompt opens:',J.evaluate('window.__p')==1,'strip gone:',J.locator('.getapp').count()==0)
    I=b.new_context(viewport={'width':390,'height':780},has_touch=True,is_mobile=True,storage_state=J.context.storage_state(),user_agent='Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1').new_page();I.route('**/*',handle);I.goto('https://rewind.test/');I.evaluate("localStorage.removeItem('rw-app')");I.reload();I.wait_for_selector('.getapp');I.click('.getapp [data-install]');I.wait_for_selector('#d-app[open]');shot(I,'ios');print('iPhone steps:',I.inner_text('#i-how').replace('\n',' / '));I.context.close()
    for h in('feed','friends','new','code','me'):
        J.goto('https://rewind.test/#'+h);J.wait_for_timeout(700);g=J.evaluate("(()=>{const n=document.querySelector('nav').getBoundingClientRect(),b=document.querySelector('#blob').getBoundingClientRect(),t=document.querySelector('nav [aria-current]').getBoundingClientRect();return [b.top-n.top,n.bottom-b.bottom,b.left-t.left,t.right-b.right,b.left-n.left,n.right-b.right].map(x=>+x.toFixed(1))})()");print('slider gaps',h,g)
    X=phone('noinvite');X.goto('https://rewind.test/');X.wait_for_selector('#v-auth:not([hidden])');X.click('[data-auth=signup]');X.wait_for_selector('#closed:not([hidden])');shot(X,'closed');print('closed door, form hidden:',not X.is_visible('#af'));X.click('[data-auth=login]');print('login form back:',X.is_visible('#a-go'))
    M=phone('maya');signup(M,'Maya Torres','maya',code=code);M.wait_for_timeout(200);print('lead:',M.inner_text('#a-lead'));M.click('#a-go');M.wait_for_selector('.first');shot(M,'welcome');M.click('#b-welcome [data-go=feed]');M.wait_for_selector('.post');M.click('[data-act=join]');M.click('[data-act=like]');M.click('.say');M.fill('.cm input','I want a donut <b>');M.click('.cm .btn');M.wait_for_selector('.cm .c');shot(M,'feed');print('maya photo loaded:',M.evaluate("document.querySelector('.pic img').naturalWidth>0"))
    print('row overlap px:',M.evaluate("(()=>{const b=[...document.querySelectorAll('.post .acts button')];let m=0;for(let i=1;i<b.length;i++){const p=b[i-1],r=document.createRange();r.selectNodeContents(p);m=Math.max(m,r.getBoundingClientRect().right-b[i].getBoundingClientRect().left)}return m})()"))
    M.goto('https://rewind.test/#feed');M.click('#v-feed .ask');M.wait_for_selector('#v-new:not([hidden])');M.click('[data-kind=poll]');M.fill('#t','Coast or canyon?');M.fill('#ch0','Coast');M.fill('#ch1','Canyon');M.click('#send');M.wait_for_timeout(300)
    D=phone('dre');signup(D,'Dre Colby','dre',code=code);D.click('#a-go');D.wait_for_selector('.first');D.click('#b-welcome [data-go=add]');D.fill('#q','maya');D.wait_for_selector('[data-ask]');shot(D,'add');D.click('[data-ask=maya]');D.wait_for_selector('[data-cancel]');D.fill('#q','Cousin Rico');D.wait_for_selector('#add-name');D.wait_for_timeout(500);D.click('#add-name');D.wait_for_timeout(200)
    D.click('nav [data-go=feed]');D.wait_for_selector('.post');print('dre before accept sees',D.locator('.post').count(),'post')
    M.goto('https://rewind.test/#feed');M.reload();M.wait_for_selector('#b-feed .pic img[src]');M.wait_for_timeout(600);P=M.locator('#b-feed .pic').first;art=M.locator('#b-feed .post',has=M.locator('.pic')).first;lk=art.locator('.lk')
    if lk.get_attribute('aria-pressed')=='true': lk.click();M.wait_for_timeout(300)
    lc=int(lk.inner_text());P.click();M.wait_for_timeout(700);print('one tap opens comments:',M.locator('.cm').count()==1);P.click();M.wait_for_timeout(700);print('one tap closes:',M.locator('.cm').count()==0)
    for v,nm in((0.9,'pop'),(0.1,'float')):
        M.evaluate("v=>{const o=Math.random;let n=0;Math.random=()=>n++?o():v}",v);P.dblclick();M.wait_for_timeout(700);shot(M,'hearts_'+nm);print(nm,'hearts:',M.locator('.hearts i').count(),'float' if M.locator('.hearts.float').count() else 'pop','liked:',lk.get_attribute('aria-pressed'),int(lk.inner_text())-lc,'comments stayed shut:',M.locator('.cm').count()==0);M.wait_for_timeout(2900)
    print('hearts cleaned up:',M.locator('.hearts').count()==0)
    J.goto('https://rewind.test/#feed');J.reload();J.wait_for_selector('.hearts p',timeout=6000);J.wait_for_timeout(500);print('poster sees:',J.inner_text('.hearts p'));shot(J,'hearts_poster');J.wait_for_timeout(3000);J.reload();J.wait_for_selector('#b-feed .pic img[src]');J.wait_for_timeout(1800);print('only once:',J.locator('.hearts').count()==0)
    M.goto('https://rewind.test/#feed');M.wait_for_selector('#b-feed .post');n=M.locator('#b-feed .post').count();J.goto('https://rewind.test/#new');J.wait_for_selector('#v-new:not([hidden])');J.click('[data-kind=text]');J.fill('#t','Fresh one');J.click('#send');J.wait_for_selector('#b-feed >> text=Fresh one')
    M.evaluate('scrollTo(0,9999)');M.click('#logo');M.wait_for_selector('#b-feed >> text=Fresh one');M.wait_for_timeout(900);print('logo refresh:',n,'->',M.locator('#b-feed .post').count(),'at top:',M.evaluate('scrollY')==0,'done:',not M.evaluate("document.getElementById('logo').classList.contains('spin')"));M.click('#logo');M.wait_for_timeout(400);print('nothing new:',M.inner_text('#toast'));shot(M,'logo');J.evaluate("document.querySelector('#b-feed .post [data-act=menu]').click()");J.click('#x-del');J.click('#a-yes');J.wait_for_timeout(400)
    M.goto('https://rewind.test/#friends');M.reload();M.wait_for_selector('[data-yes]');shot(M,'friends');M.click('[data-yes]');M.wait_for_timeout(400)
    D.reload();D.wait_for_selector('.post');D.wait_for_timeout(300);print('dre after accept sees',D.locator('.post').count());D.click('.opt >> nth=0');D.wait_for_timeout(200);print(D.inner_text('.poll').replace('\n',' '))
    D.click('.post >> nth=0 >> .name');D.wait_for_selector('#p-top8');D.click('#p-top8');D.wait_for_timeout(400);shot(D,'mayapage');print(D.inner_text('#p-top8'))
    D.click('nav [data-go=friends]');D.wait_for_selector('.top8');shot(D,'drefriends');D.click('#top-edit');D.click('[data-up="1"]');shot(D,'top');D.click('#t-save');D.wait_for_timeout(300);print('top8:',D.inner_text('.top8').replace('\n',' '))
    D.goto('https://rewind.test/#u-maya');D.click('[data-more]');D.click('#m-list >> text=Report');D.fill('#r-why','Test report');D.click('#rf .on');D.wait_for_timeout(300)
    J.goto('https://rewind.test/#feed');J.reload();J.wait_for_selector('.alert');J.click('.alert');J.wait_for_selector('.rep');shot(J,'reports');J.click('[data-settle=none]');J.wait_for_timeout(200)
    D.goto('https://rewind.test/#u-maya');D.click('[data-more]');D.click('#m-list >> text=Block');D.click('#a-yes');D.wait_for_timeout(400);print('dre after block',D.locator('#b-feed .post').count())
    J.goto('https://rewind.test/#account');J.wait_for_selector('#logout');shot(J,'account')
    M.goto('https://rewind.test/#account');M.click('#del-me');M.click('#a-yes');M.wait_for_selector('#v-auth:not([hidden])');print('maya gone:',M.inner_text('#a-err'));M.fill('#a-email','maya@example.com');M.fill('#a-pass','longpassword');M.click('#a-go');M.wait_for_timeout(300);print('login:',M.inner_text('#a-err'));shot(M,'login')
    D.goto('https://rewind.test/#account');D.click('#logout');D.wait_for_selector('#v-auth:not([hidden])');D.fill('#a-email','dre@example.com');D.fill('#a-pass','longpassword');D.click('#a-go');D.wait_for_selector('#v-feed:not([hidden])')
    for w in(320,360,1000):
        J.set_viewport_size({'width':w,'height':780})
        for h in('feed','me','friends','new','add','code','account'):
            J.goto('https://rewind.test/#'+h);J.wait_for_timeout(200);o=J.evaluate('document.documentElement.scrollWidth-innerWidth')
            if o>0: print('OVERFLOW',w,h,o)
    b.close()
print('ERRORS',errs);srv.kill()
