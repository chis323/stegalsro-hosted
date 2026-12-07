// Stegals – tiny dependency-free server: static files + JSON API + SQLite (node:sqlite) + email/password auth.
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const Stripe = require('stripe'), nodemailer = require('nodemailer');
const PORT = process.env.PORT || 3000, ROOT = __dirname, PUB = path.join(ROOT, 'public'), UP = path.join(ROOT, 'uploads');
const EUR_TO_RON = 5.3421, FREE_SHIPPING = 300, COMPANY_EMAIL = 'stegalsclothingstore@gmail.com';
const stripe = process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY) : null;
const mailReady = () => !!(process.env.MAIL_USER && process.env.MAIL_APP_PASSWORD);
const mailer = mailReady() ? nodemailer.createTransport({service:'gmail',auth:{user:process.env.MAIL_USER,pass:process.env.MAIL_APP_PASSWORD.replace(/\s/g,'')}}) : null;
const SITE_URL = (process.env.SITE_URL || `http://localhost:${PORT}`).replace(/\/$/,'');
fs.mkdirSync(path.join(ROOT, 'data'), { recursive: true }); fs.mkdirSync(UP, { recursive: true });
const db = new DatabaseSync(path.join(ROOT, 'data', 'stegals.db'));
db.exec(`CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE,name TEXT,salt TEXT,hash TEXT,admin INTEGER DEFAULT 0,created INTEGER);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id TEXT,expires INTEGER);
CREATE TABLE IF NOT EXISTS docs(coll TEXT,id TEXT,data TEXT,PRIMARY KEY(coll,id));`);

// Preserve the original full name for older accounts and store separate fields going forward.
for (const col of ['family_name','given_name']) if (!db.prepare('PRAGMA table_info(users)').all().some(c=>c.name===col)) db.exec(`ALTER TABLE users ADD COLUMN ${col} TEXT`);
const splitName = value => {const [familyName='',...rest]=String(value||'').trim().split(/\s+/);return {familyName,givenName:rest.join(' ')};};
function accountNames(u) {return u.family_name!=null&&u.given_name!=null?{familyName:u.family_name,givenName:u.given_name}:splitName(u.name);}
// Convert data from the earlier euro-priced version once; new records are stored in RON.
if (!db.prepare("SELECT 1 FROM docs WHERE coll='_meta' AND id='currency_ron_v1'").get()) {
  const lei = n => Math.round((Number(n || 0) * EUR_TO_RON + Number.EPSILON) * 100) / 100;
  for (const r of db.prepare("SELECT id,data FROM docs WHERE coll='products'").all()) {
    const p = JSON.parse(r.data); p.price = lei(p.price); if (p.old) p.old = lei(p.old); p.currency = 'RON';
    db.prepare('UPDATE docs SET data=? WHERE coll=? AND id=?').run(JSON.stringify(p), 'products', r.id);
  }
  for (const r of db.prepare("SELECT id,data FROM docs WHERE coll='orders'").all()) {
    const d = JSON.parse(r.data); d.list = (d.list || []).map(o => ({...o, items:(o.items || []).map(i=>({...i,price:lei(i.price)})), total:lei(o.total), shippingFee:lei(o.shippingFee || 0), currency:'RON'}));
    db.prepare('UPDATE docs SET data=? WHERE coll=? AND id=?').run(JSON.stringify(d), 'orders', r.id);
  }
  db.prepare('INSERT INTO docs VALUES(?,?,?)').run('_meta','currency_ron_v1',JSON.stringify({rate:EUR_TO_RON,convertedAt:Date.now()}));
}

// ---- starter products (only inserted into an empty database) ----
if (db.prepare("SELECT COUNT(*) c FROM docs WHERE coll='products'").get().c === 0) {
  const S = [['Pijamale lungi din bumbac Elisabetta','Pyjamas',213.68,0,'2 pijamale = -30%','#7b1e3a'],['Pijamale lungi din bambus Carmen','Pyjamas',293.28,0,'Premium','#b9a99a'],
  ['Cămașă de noapte din viscoză Alda','Pyjamas',266.57,0,'Premium','#d9c9b6'],['Pijamale călduroase din bumbac cu vulpi','Pyjamas',213.68,0,'2 pijamale = -30%','#8fa3b8'],
  ['Dresuri termice din micropolar','Tights',69.39,0,'Promoție 3+1','#2b2b2e'],['Dresuri ultraușoare din bumbac','Tights',50.70,0,'Promoție 3+1','#5a4a42'],
  ['Șosete scurte moi din cașmir','Socks',32.00,0,'Fabricat în Italia','#3b3a3d'],['Șosete lungi călduroase din bumbac','Socks',21.31,42.68,'Reducere 50%','#1f3556'],
  ['Bustieră fără cusături','Underwear',80.08,0,'Nou','#d8b4a6'],['Bluză călduroasă din bumbac, cu mânecă lungă','Clothing',106.79,0,'','#c9c1b6']];
  S.forEach((s, i) => db.prepare('INSERT INTO docs VALUES(?,?,?)').run('products', 'p' + (i + 1), JSON.stringify({ name: s[0], cat: s[1], price: s[2], old: s[3], badge: s[4], color: s[5], currency:'RON', desc: 'Material moale și confortabil, creat pentru purtare în fiecare zi.', sizes: 'S,M,L,XL,XXL,3XL', comp: '100% bumbac', care: 'Spălare la 30°C. Nu folosi înălbitor sau uscător. Calcă la temperatură joasă.', img: '', soldOut: false, stock: null, created: i + 1 })));
}

// ---- auth helpers ----
const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 64).toString('hex');
const parseCookies = r => Object.fromEntries((r.headers.cookie || '').split(';').map(c => c.trim().split('=')).filter(c => c[0]));
function session(req) {
  const t = parseCookies(req).sid; if (!t) return null;
  return db.prepare('SELECT u.id,u.email,u.name,u.admin,u.family_name,u.given_name FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?').get(t, Date.now()) || null;
}
function startSession(res, uid) {
  const token = crypto.randomBytes(32).toString('hex'), maxAge = 30 * 86400;
  db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(token, uid, Date.now() + maxAge * 1000);
  res.setHeader('Set-Cookie', `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${process.env.SECURE_COOKIES ? '; Secure' : ''}`);
}
const tries = new Map();
function throttled(ip) { const n = Date.now(), a = (tries.get(ip) || []).filter(t => n - t < 60000); a.push(n); tries.set(ip, a); return a.length > 10; }

// ---- access rules (enforced here, not in the browser) ----
function allowed(u, mode, coll, id) {
  const admin = !!(u && u.admin);
  if (coll === 'products' || coll === 'status') return mode === 'read' || admin;       // everyone reads, admin writes
  if (coll === 'orders') return mode === 'read' && (admin || (!!u && id === u.id));
  if (u && coll === 'data/users/' + u.id) return true;                                  // private customer data
  return false;
}

const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
const body = (req, max) => new Promise((ok, no) => { const c = []; let n = 0; req.on('data', d => { n += d.length; if (n > max) { no(new Error('too big')); req.destroy(); } else c.push(d); }); req.on('end', () => ok(Buffer.concat(c))); req.on('error', no); });
const okName = s => /^[\w\-\/]{1,200}$/.test(s || '');
const SHIPPING = { fan_courier:{name:'FAN Courier',fee:25}, easybox:{name:'Easybox',fee:17}, fanbox:{name:'FANbox',fee:17}, shop_pickup:{name:'Shop pick-up',fee:0} };
const roundLei = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
function parseJSON(buf) { try { return JSON.parse(buf.toString()); } catch { return null; } }
function validCustomer(c) {
  const a=c&&c.address||{};
  return c && String(c.name||'').trim().length >= 2 && /^\S+@\S+\.\S+$/.test(String(c.email||'')) && String(c.phone||'').trim().length >= 6 &&
    String(a.street||'').trim().length >= 2 && String(a.number||'').trim().length >= 1 && String(a.county||'').trim().length >= 2 &&
    String(a.commune||'').trim().length >= 2 && /^\d{6}$/.test(String(a.postalCode||'').trim()) && String(c.addr||'').trim().length >= 6;
}
function saveCustomerProfile(uid,c) {
  const coll='data/users/'+uid,row=db.prepare('SELECT data FROM docs WHERE coll=? AND id=?').get(coll,'profile'),old=row?JSON.parse(row.data):{};
  const profile={...old,email:String(c.email).trim(),phone:String(c.phone).trim(),addr:String(c.addr).trim(),address:c.address,created:old.created||Date.now()};
  db.prepare('INSERT OR REPLACE INTO docs VALUES(?,?,?)').run(coll,'profile',JSON.stringify(profile));
}
const normalizedEmail = email => String(email||'').trim().toLowerCase();
const guestOrderKey = email => crypto.createHash('sha256').update(normalizedEmail(email)).digest('hex');
function orderTransaction(work) {
  db.exec('BEGIN IMMEDIATE');
  try{const result=work();db.exec('COMMIT');return result;}
  catch(error){db.exec('ROLLBACK');throw error;}
}
function changeOrderStock(items, restore=false, allowShortage=false) {
  const quantities=new Map();
  for(const item of items)quantities.set(item.id,(quantities.get(item.id)||0)+item.q);
  const applied=[],shortages=[];
  for(const [id,q] of quantities){
    const row=db.prepare("SELECT data FROM docs WHERE coll='products' AND id=?").get(id);
    const product=row&&JSON.parse(row.data);
    if(restore&&(!product||typeof product.stock!=='number'))continue;
    const available=!product||product.soldOut?0:typeof product.stock==='number'?Math.max(0,product.stock):Infinity;
    if(!restore&&available<q){
      if(!allowShortage)throw new Error('Un produs nu mai este disponibil în cantitatea selectată.');
      shortages.push({id,q:q-available});
    }
    if(!product||typeof product.stock!=='number')continue;
    const count=restore?q:Math.min(q,available);
    if(count){
      product.stock+=restore?count:-count;
      db.prepare("UPDATE docs SET data=? WHERE coll='products' AND id=?").run(JSON.stringify(product),id);
      applied.push({id,q:count});
    }
  }
  return {applied,shortages};
}
function insertOrder(key, order, guest=false) {
  return orderTransaction(()=>{
    const row=db.prepare("SELECT data FROM docs WHERE coll='orders' AND id=?").get(key);
    const data=row?JSON.parse(row.data):{list:[]};
    const existing=data.list.find(item=>item.id===order.id);
    if(existing)return existing;
    const {applied,shortages}=changeOrderStock(order.items,false,!!order.paidAt);
    const saved={...order,emailSent:false,stockApplied:applied,stockShortages:shortages,...(guest?{guestOrder:true}:{})};
    data.list.push(saved);
    if(guest)Object.assign(data,{guest:true,email:normalizedEmail(order.customer.email)});
    db.prepare('INSERT OR REPLACE INTO docs VALUES(?,?,?)').run('orders',key,JSON.stringify(data));
    return saved;
  });
}
function updateOrderMail(key, saved) {
  db.prepare(`UPDATE docs SET data=json_set(data,'$.list[' || (
    SELECT j.key FROM json_each(docs.data,'$.list') j WHERE json_extract(j.value,'$.id')=?
  ) || '].emailSent',json(?),'$.list[' || (
    SELECT j.key FROM json_each(docs.data,'$.list') j WHERE json_extract(j.value,'$.id')=?
  ) || '].emailSending',json(?)) WHERE coll='orders' AND id=?`)
    .run(saved.id,JSON.stringify(saved.emailSent),saved.id,JSON.stringify(saved.emailSending??null),key);
}
async function saveGuestOrderAndNotify(order) {
  const key='guest-'+guestOrderKey(order.customer.email);
  const saved=insertOrder(key,order,true);
  if(!saved.emailSent){
    if(saved.emailSending&&Date.now()-saved.emailSending<120000)return {order:saved,emailSent:false};
    saved.emailSending=Date.now();updateOrderMail(key,saved);
    try{await sendOrderEmail(saved);saved.emailSent=true;delete saved.emailSending;updateOrderMail(key,saved);}
    catch(e){delete saved.emailSending;updateOrderMail(key,saved);console.error('Guest order email could not be sent:',e.message);}
  }
  return {order:saved,emailSent:!!saved.emailSent};
}
function claimGuestOrders(uid,email){
  const key='guest-'+guestOrderKey(email),row=db.prepare("SELECT data FROM docs WHERE coll='orders' AND id=?").get(key);if(!row)return;
  const guest=JSON.parse(row.data),ownRow=db.prepare("SELECT data FROM docs WHERE coll='orders' AND id=?").get(uid),own=ownRow?JSON.parse(ownRow.data):{list:[]};
  const ids=new Set((own.list||[]).map(o=>o.id));own.list=[...(own.list||[]),...(guest.list||[]).filter(o=>!ids.has(o.id))];
  own.list=own.list.map(o=>{if(o.guestOrder){const copy={...o};delete copy.guestOrder;return copy}return o});
  db.prepare('INSERT OR REPLACE INTO docs VALUES(?,?,?)').run('orders',uid,JSON.stringify(own));db.prepare("DELETE FROM docs WHERE coll='orders' AND id=?").run(key);
}
function pricedItems(input) {
  if (!Array.isArray(input) || !input.length || input.length > 30) throw new Error('Produsele din comandă nu sunt valide.');
  const requested={};
  for(const i of input){const id=String(i.id||''),q=Number(i.q);if(!/^[\w-]{1,100}$/.test(id)||!Number.isInteger(q)||q<1||q>20)throw new Error('Cantitatea selectată nu este validă.');requested[id]=(requested[id]||0)+q;}
  return input.map(i => {
    const id=String(i.id||''), q=Number(i.q), size=String(i.size||'');
    if (!/^[\w-]{1,100}$/.test(id) || !Number.isInteger(q) || q<1 || q>20) throw new Error('Cantitatea selectată nu este validă.');
    const row=db.prepare("SELECT data FROM docs WHERE coll='products' AND id=?").get(id);
    if (!row) throw new Error('Un produs nu mai este disponibil.');
    const p=JSON.parse(row.data), sizes=String(p.sizes||'').split(',').map(x=>x.trim()).filter(Boolean);
    if (p.soldOut || (typeof p.stock==='number' && p.stock<requested[id])) throw new Error('Un produs nu mai este disponibil în cantitatea selectată.');
    if (sizes.length && !sizes.includes(size)) throw new Error('Alege o mărime disponibilă pentru fiecare produs.');
    return {id,name:String(p.name||'Produs'),price:roundLei(p.price),size,q};
  });
}
function shippingFor(method, subtotal) {
  const option=SHIPPING[method]; if (!option) throw new Error('Selectează o metodă de livrare validă.');
  return subtotal>=FREE_SHIPPING ? 0 : option.fee;
}
async function prepareRambursInvoice(order){
    const scope=(process.env.STRIPE_SECRET_KEY.includes('_live_')?'live-':'test-')+order.id;
    const stored=db.prepare("SELECT data FROM docs WHERE coll='ramburs_invoices' AND id=?").get(scope);
    const record=stored?JSON.parse(stored.data):{};
    const save=()=>db.prepare('INSERT OR REPLACE INTO docs VALUES(?,?,?)').run('ramburs_invoices',scope,JSON.stringify(record));
    const key=step=>({idempotencyKey:'stegals-ramburs-'+scope+'-'+step});
      if(record.ready){
        const invoice=await stripe.invoices.retrieve(record.invoice);
        return {invoice,key};
      }
      if(!record.invoice){
        const customer=await stripe.customers.create({name:order.customer.name,email:order.customer.email,
          address:{line1:order.customer.addr,country:'RO'}},key('customer'));
        const invoice=await stripe.invoices.create({customer:customer.id,currency:'ron',collection_method:'charge_automatically',
          auto_advance:false,pending_invoice_items_behavior:'exclude',
          metadata:{orderId:order.id},description:'Plată ramburs, la livrare'},key('invoice'));
        Object.assign(record,{invoice:invoice.id,customer:customer.id,lines:0});save();
      }
      const lines=order.items.map(i=>({description:i.q+' × '+i.name+(i.size?' ('+i.size+')':''),amount:Math.round(i.price*100)*i.q}));
      if(order.shippingFee>0)lines.push({description:'Livrare — '+order.shippingMethodName,amount:Math.round(order.shippingFee*100)});
      for(let index=record.lines;index<lines.length;index++){
        await stripe.invoiceItems.create({customer:record.customer,invoice:record.invoice,currency:'ron',...lines[index]},key('line-'+index));
        record.lines=index+1;save();
      }
      record.ready=true;save();
      const invoice=await stripe.invoices.retrieve(record.invoice);
      return {invoice,key};
}
async function finalizeRambursInvoice(invoice,order,key){
  if(invoice.status!=='draft')return invoice;
  if(invoice.currency!=='ron'||invoice.total!==Math.round(order.total*100))throw new Error('Totalul facturii nu corespunde comenzii.');
  return stripe.invoices.finalizeInvoice(invoice.id,{auto_advance:false},key('finalize'));
}
async function sendCustomerConfirmation(order, invoice) {
  const lei=value=>new Intl.NumberFormat('ro-RO',{style:'currency',currency:'RON'}).format(value);
  const items=order.items.map(item=>`${item.q} × ${item.name}${item.size?' ('+item.size+')':''} · ${lei(item.price*item.q)}`);
  const text=[
    `Bună, ${order.customer.name}!`, '',
    `Am înregistrat comanda ${order.id}.`, '', ...items, '',
    `Subtotal: ${lei(order.subtotal)}`,
    `Livrare (${order.shippingMethodName}): ${lei(order.shippingFee)}`,
    `${order.paidAt?'Total achitat cu cardul':'Total de achitat la livrare'}: ${lei(order.total)}`, '',
    'Pentru întrebări, răspunde la acest mesaj.', 'Echipa STEGALS'
  ].join('\n');
  const pdf=invoice?.invoice_pdf ? new URL(invoice.invoice_pdf) : null;
  const attachments=pdf?.protocol==='https:'&&['pay.stripe.com','invoice.stripe.com'].includes(pdf.hostname)
    ? [{filename:`Factura-STEGALS-${order.id}.pdf`,path:pdf.href,contentType:'application/pdf'}] : [];
  await mailer.sendMail({from:process.env.MAIL_FROM||process.env.MAIL_USER,
    to:order.customer.email,replyTo:COMPANY_EMAIL,subject:`Confirmare comandă STEGALS ${order.id}`,text,attachments});
}
async function confirmOrderCustomer(order, uid, invoice) {
  const key=uid||'guest-'+guestOrderKey(order.customer.email);
  const update=db.prepare(`UPDATE docs SET data=json_set(data,'$.list[' || (
    SELECT j.key FROM json_each(docs.data,'$.list') j WHERE json_extract(j.value,'$.id')=?
  ) || '].' || ?,json(?)) WHERE coll='orders' AND id=?`);
  const read=db.prepare("SELECT j.value FROM docs, json_each(docs.data,'$.list') j WHERE docs.coll='orders' AND docs.id=? AND json_extract(j.value,'$.id')=?");
  const saved=JSON.parse(read.get(key,order.id).value);
  if(saved.customerEmailSent)return true;
  if(saved.customerEmailSending && Date.now()-saved.customerEmailSending<120000)return false;
  update.run(order.id,'customerEmailSending',JSON.stringify(Date.now()),key);
  try{
    await sendCustomerConfirmation(saved, invoice);
    update.run(order.id,'customerEmailSent','true',key);
    return true;
  }catch(error){
    console.error('Customer confirmation email could not be sent:',error.code||error.name);
    return false;
  }finally{update.run(order.id,'customerEmailSending','null',key);}
}
async function sendOrderEmail(order) {
  if (!mailer) throw new Error('Lipsește configurarea e-mailului pentru comenzi.');
  const lines=order.items.map(i=>`• ${i.q} × ${i.name}${i.size?` (${i.size})`:''} — ${i.price.toFixed(2)} lei`).join('\n');
  const a=order.customer.address||{};
  const text=[`Comandă Stegals ${order.id}`,`Stare plată: ${order.paymentStatus||'Plată ramburs'}`,`Client: ${order.customer.name}`,`E-mail: ${order.customer.email}`,`Telefon: ${order.customer.phone}`,`Adresă: ${order.customer.addr}`,`Strada: ${a.street||''}`,`Număr: ${a.number||''}`,`Detalii suplimentare: ${a.details||'—'}`,`Județ: ${a.county||''}`,`Comuna/localitate: ${a.commune||''}`,`Cod poștal: ${a.postalCode||''}`,`Livrare: ${order.shippingMethodName}`,`Metodă plată: ${order.payment}`,``,`Produse:`,` ${lines}`,``,`Subtotal: ${order.subtotal.toFixed(2)} lei`,`Livrare: ${order.shippingFee===0?'Gratuită':order.shippingFee.toFixed(2)+' lei'}`,`Total: ${order.total.toFixed(2)} lei`].join('\n');
  await mailer.sendMail({from:process.env.MAIL_FROM||process.env.MAIL_USER,to:COMPANY_EMAIL,replyTo:order.customer.email,subject:`Comandă nouă Stegals ${order.id}`,text});
}
async function saveOrderAndNotify(uid, order) {
  const saved=insertOrder(uid,order);
  if (!saved.emailSent) {
    if(saved.emailSending && Date.now()-saved.emailSending<120000)return {order:saved,emailSent:false};
    saved.emailSending=Date.now();updateOrderMail(uid,saved);
    try { await sendOrderEmail(saved); saved.emailSent=true;delete saved.emailSending;updateOrderMail(uid,saved); }
    catch(e) { delete saved.emailSending;updateOrderMail(uid,saved);console.error('Order email could not be sent:',e.message); }
  }
  return {order:saved,emailSent:!!saved.emailSent};
}
function safeOrder(uid, customer, items, shippingMethod, payment, paymentStatus='Plată ramburs') {
  if (!validCustomer(customer)) throw new Error('Verifică numele, e-mailul, telefonul și adresa de livrare.');
  const priced=pricedItems(items),subtotal=roundLei(priced.reduce((a,i)=>a+i.price*i.q,0)),shippingFee=shippingFor(shippingMethod,subtotal);
  return {customer:{name:String(customer.name).trim(),email:String(customer.email).trim(),phone:String(customer.phone).trim(),addr:String(customer.addr).trim(),address:{street:String(customer.address.street).trim(),number:String(customer.address.number).trim(),details:String(customer.address.details||'').trim(),county:String(customer.address.county).trim(),commune:String(customer.address.commune).trim(),postalCode:String(customer.address.postalCode).trim()}},items:priced,subtotal,shippingMethod,shippingMethodName:SHIPPING[shippingMethod].name,shippingFee,total:roundLei(subtotal+shippingFee),payment,paymentStatus,currency:'RON',created:Date.now()};
}
async function finishStripeSession(session) {
  if (session.status!=='complete' || session.payment_status!=='paid') throw new Error('Plata nu este confirmată.');
  const draftRow=db.prepare("SELECT data FROM docs WHERE coll='stripe_sessions' AND id=?").get(session.id);
  if (!draftRow) throw new Error('Detaliile comenzii nu au fost găsite.');
  const draft=JSON.parse(draftRow.data);
  if (session.currency!=='ron' || session.amount_total!==Math.round(draft.order.total*100) || session.metadata?.orderId!==draft.order.id) throw new Error('Sesiunea Stripe nu corespunde comenzii.');
  if (draft.uid && session.metadata?.uid!==draft.uid) throw new Error('Sesiunea de plată nu corespunde contului.');
  const order={...draft.order,payment:'Card bancar (Stripe)',paymentStatus:'Plătită prin Stripe',paidAt:Date.now()};
  const result=draft.uid?await saveOrderAndNotify(draft.uid,order):await saveGuestOrderAndNotify(order);
  let customerEmailSent=false;
  try {
    let invoice=null;
    if(session.invoice_creation?.enabled || session.invoice){
      const invoiceId=typeof session.invoice==='string'?session.invoice:session.invoice?.id;
      if(invoiceId)invoice=await stripe.invoices.retrieve(invoiceId);
      else {
        const current=await stripe.checkout.sessions.retrieve(session.id,{expand:['invoice']});
        invoice=current.invoice;
      }
      if(invoice?.status!=='paid'||!invoice.invoice_pdf)throw new Error('Factura Stripe nu este încă disponibilă.');
    }
    customerEmailSent=await confirmOrderCustomer(result.order,draft.uid,invoice);
  }catch(error){console.error('Card order confirmation pending:',error.code||error.message);}
  draft.emailSent=result.emailSent; draft.orderId=order.id;
  db.prepare('INSERT OR REPLACE INTO docs VALUES(?,?,?)').run('stripe_sessions',session.id,JSON.stringify(draft));
  return {...result,customerEmailSent};
}

async function api(req, res, url, u) {
  const m = req.method, p = url.pathname;
  if (m !== 'GET') {
    const o = req.headers.origin; if (o && new URL(o).host !== req.headers.host) return send(res, 403, { error: 'Forbidden' });
  }
  if (p === '/api/me') return send(res, 200, { user: u && { id:u.id,name:u.name,...accountNames(u),email:u.email,admin:!!u.admin } });
  if (p === '/api/logout' && m === 'POST') { const t = parseCookies(req).sid; if (t) db.prepare('DELETE FROM sessions WHERE token=?').run(t); res.setHeader('Set-Cookie', 'sid=; Path=/; Max-Age=0'); return send(res, 200, {}); }
  if ((p === '/api/register' || p === '/api/login') && m === 'POST') {
    if (throttled(req.socket.remoteAddress)) return send(res, 429, { error: 'Too many attempts. Try again in a minute.' });
    let b; try { b = JSON.parse((await body(req, 10000)).toString()); } catch { return send(res, 400, { error: 'Bad request' }); }
      const email = normalizedEmail(b.email), pw = String(b.password || '');
    if (p === '/api/register') {
      const parts=splitName(b.name),familyName=String(b.familyName??parts.familyName).trim().slice(0,80),givenName=String(b.givenName??parts.givenName).trim().slice(0,80),name=[familyName,givenName].filter(Boolean).join(' ');
      if (!familyName||!givenName) return send(res, 400, { error: 'Please enter your name.' });
      if (!/^\S+@\S+\.\S+$/.test(email)) return send(res, 400, { error: 'Enter a valid email.' });
      if (pw.length < 8) return send(res, 400, { error: 'Password must be at least 8 characters.' });
      if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) return send(res, 409, { error: 'That email is already registered.' });
      const first = db.prepare('SELECT COUNT(*) c FROM users').get().c === 0;
      const admin = first || (process.env.ADMIN_EMAIL || '').toLowerCase() === email ? 1 : 0;
      const id = crypto.randomUUID().replace(/-/g, ''), salt = crypto.randomBytes(16).toString('hex');
      db.prepare('INSERT INTO users(id,email,name,salt,hash,admin,created,family_name,given_name) VALUES(?,?,?,?,?,?,?,?,?)').run(id,email,name,salt,hashPw(pw,salt),admin,Date.now(),familyName,givenName);
      claimGuestOrders(id,email);startSession(res, id); return send(res, 200, { ok: true });
    }
    const r = db.prepare('SELECT * FROM users WHERE email=?').get(email);
    const good = r && crypto.timingSafeEqual(Buffer.from(hashPw(pw, r.salt), 'hex'), Buffer.from(r.hash, 'hex'));
    if (!good) return send(res, 401, { error: 'Wrong email or password.' });
    claimGuestOrders(r.id,email);
    startSession(res, r.id); return send(res, 200, { ok: true });
  }
  if (p === '/api/profile' && m === 'PUT') {
    if(!u)return send(res,401,{error:'Autentifică-te pentru a actualiza profilul.'});
    const b=parseJSON(await body(req,30000));if(!b)return send(res,400,{error:'Datele profilului nu sunt valide.'});
    const parts=splitName(b.name),familyName=String(b.familyName??parts.familyName).trim().slice(0,80),givenName=String(b.givenName??parts.givenName).trim().slice(0,80),name=[familyName,givenName].filter(Boolean).join(' '),email=normalizedEmail(b.email),phone=String(b.phone||'').trim(),addr=b.address||{};
    if(!familyName||!givenName||!/^\S+@\S+\.\S+$/.test(email)||phone.length<6)return send(res,400,{error:'Verifică numele, e-mailul și numărul de telefon.'});
    const taken=db.prepare('SELECT id FROM users WHERE email=? AND id<>?').get(email,u.id);if(taken)return send(res,409,{error:'Această adresă de e-mail este deja folosită.'});
    const current=db.prepare('SELECT * FROM users WHERE id=?').get(u.id);if(!current)return send(res,401,{error:'Contul nu mai este disponibil.'});
    const currentPw=String(b.currentPassword||''),newPw=String(b.newPassword||'');
    if(newPw){if(!currentPw||!crypto.timingSafeEqual(Buffer.from(hashPw(currentPw,current.salt),'hex'),Buffer.from(current.hash,'hex')))return send(res,400,{error:'Parola actuală este incorectă.'});if(newPw.length<8)return send(res,400,{error:'Parola nouă trebuie să aibă cel puțin 8 caractere.'});const salt=crypto.randomBytes(16).toString('hex');db.prepare('UPDATE users SET name=?,email=?,salt=?,hash=?,family_name=?,given_name=? WHERE id=?').run(name,email,salt,hashPw(newPw,salt),familyName,givenName,u.id);}
    else db.prepare('UPDATE users SET name=?,email=?,family_name=?,given_name=? WHERE id=?').run(name,email,familyName,givenName,u.id);
    const oldRow=db.prepare('SELECT data FROM docs WHERE coll=? AND id=?').get('data/users/'+u.id,'profile'),old=oldRow?JSON.parse(oldRow.data):{};
    const cleanAddress={street:String(addr.street||'').trim(),number:String(addr.number||'').trim(),details:String(addr.details||'').trim(),county:String(addr.county||'').trim(),commune:String(addr.commune||'').trim(),postalCode:String(addr.postalCode||'').trim()};
    const addressLine=[`${cleanAddress.street} ${cleanAddress.number}`.trim(),cleanAddress.details,cleanAddress.commune,cleanAddress.county,cleanAddress.postalCode].filter(Boolean).join(', ');
    db.prepare('INSERT OR REPLACE INTO docs VALUES(?,?,?)').run('data/users/'+u.id,'profile',JSON.stringify({...old,name,familyName,givenName,email,phone,addr:addressLine,address:cleanAddress,created:old.created||Date.now()}));
    if(email!==normalizedEmail(current.email))claimGuestOrders(u.id,email);
    return send(res,200,{ok:true});
  }
  if(p==='/api/admin/order-status'&&m==='POST'){
    if(!u?.admin)return send(res,403,{error:'Acces rezervat administratorilor.'});
    const input=parseJSON(await body(req,4000));
    if(!['New','Confirmed','Delivered','Cancelled'].includes(input?.status))return send(res,400,{error:'Stare invalidă.'});
    try{
      orderTransaction(()=>{
        const row=db.prepare("SELECT data FROM docs WHERE coll='orders' AND id=?").get(String(input.owner||''));
        const data=row&&JSON.parse(row.data);
        const order=data?.list.find(item=>item.id===input.id);
        if(!order)throw new Error('Comanda nu a fost găsită.');
        const oldRow=db.prepare("SELECT data FROM docs WHERE coll='status' AND id=?").get(order.id);
        const state=oldRow?JSON.parse(oldRow.data):{};
        const previous=state.v||'New';
        const legacyDeducted=status=>status==='Confirmed'||status==='Delivered';
        if(Array.isArray(order.stockApplied)){
          if(previous!=='Cancelled'&&input.status==='Cancelled'){
            changeOrderStock(order.stockApplied,true);
            order.stockApplied=[];
            order.stockShortages=[];
          }else if(previous==='Cancelled'&&input.status!=='Cancelled'){
            order.stockApplied=changeOrderStock(order.items).applied;
          }
        }else if(legacyDeducted(previous)!==legacyDeducted(input.status)){
          changeOrderStock(order.items,!legacyDeducted(input.status));
        }
        db.prepare("UPDATE docs SET data=? WHERE coll='orders' AND id=?").run(JSON.stringify(data),String(input.owner));
        db.prepare('INSERT OR REPLACE INTO docs VALUES(?,?,?)').run('status',order.id,JSON.stringify({...state,v:input.status}));
      });
      return send(res,200,{ok:true});
    }catch(error){return send(res,409,{error:error.message});}
  }
  if (p === '/api/admin/ramburs-invoice' && m === 'POST') {
    if (!u?.admin) return send(res,403,{error:'Acces rezervat administratorilor.'});
    if (!stripe) return send(res,503,{error:'Stripe nu este configurat.'});
    const input=parseJSON(await body(req,4000));
    if(!['draft','paid'].includes(input?.action))return send(res,400,{error:'Acțiune necunoscută.'});
    const row=db.prepare(`SELECT j.value FROM docs, json_each(docs.data,'$.list') AS j
      WHERE docs.coll='orders' AND docs.id=? AND json_extract(j.value,'$.id')=?`).get(String(input.owner||''),String(input.orderId||''));
    const order=row&&JSON.parse(row.value);
    if(order?.payment!=='Ramburs')return send(res,404,{error:'Comanda ramburs nu a fost găsită.'});
    const state=db.prepare("SELECT data FROM docs WHERE coll='status' AND id=?").get(order.id);
    if(state&&JSON.parse(state.data).v==='Cancelled')return send(res,409,{error:'Comanda este anulată.'});
    try{
      const prepared=await prepareRambursInvoice(order);
      let invoice=prepared.invoice;
      if(input.action==='paid'){
        invoice=await finalizeRambursInvoice(invoice,order,prepared.key);
        if(invoice.status==='open'){
          if(invoice.currency!=='ron'||invoice.amount_remaining!==Math.round(order.total*100))return send(res,409,{error:'Soldul facturii nu corespunde totalului comenzii.'});
          invoice=await stripe.invoices.pay(invoice.id,{paid_out_of_band:true},prepared.key('paid'));
        }
        if(invoice.status!=='paid')return send(res,409,{error:'Factura nu poate fi marcată ca încasată.'});
      }
      return send(res,200,{invoiceId:invoice.id,status:invoice.status,invoicePdf:invoice.status==='paid'?invoice.invoice_pdf:null});
    }catch(error){
      console.error('Stripe ramburs invoice:',error.code||error.name);
      return send(res,502,{error:'Stripe nu a putut procesa factura. Încearcă din nou și verifică Dashboard-ul.'});
    }
  }
  if (p === '/api/place-order' && m === 'POST') {
    if (!mailReady()) return send(res,503,{error:'Comenzile sunt dezactivate momentan: configurează e-mailul firmei pe server.'});
    const b=parseJSON(await body(req,100000));if(!b)return send(res,400,{error:'Datele comenzii nu sunt valide.'});
    try {
      if (b.payment!=='Ramburs') throw new Error('Selectează o metodă de plată validă.');
      if (!/^[\w-]{8,100}$/.test(String(b.clientOrderId||''))) throw new Error('Numărul comenzii nu este valid.');
      const orderKey=u?.id||'guest-'+guestOrderKey(b.customer?.email);
      const savedRow=db.prepare("SELECT data FROM docs WHERE coll='orders' AND id=?").get(orderKey);
      const existing=savedRow&&JSON.parse(savedRow.data).list.find(item=>item.id===String(b.clientOrderId));
      if(existing&&existing.payment!=='Ramburs')return send(res,409,{error:'Numărul comenzii este deja folosit.'});
      const order=existing||{id:String(b.clientOrderId),...safeOrder(u&&u.id,b.customer,b.items,b.shippingMethod,'Ramburs','Plată la livrare')};
      if(u)saveCustomerProfile(u.id,order.customer);
      const result=u?await saveOrderAndNotify(u.id,order):await saveGuestOrderAndNotify(order);
      if(!result.emailSent)return send(res,503,{orderId:order.id,emailSent:false,error:'Comanda este salvată, dar e-mailul nu a putut fi trimis. Încearcă din nou.'});
      // Send the invoice as a PDF through the store mailer, with Stripe collection disabled.
      const invoiceTask=stripe?prepareRambursInvoice(result.order)
        .then(({invoice,key})=>finalizeRambursInvoice(invoice,result.order,key))
        .catch(error=>console.error('Automatic ramburs invoice:',error.code||error.name)):null;
      const invoice=await invoiceTask;
      const customerEmailSent=await confirmOrderCustomer(result.order,u?.id,invoice);
      return send(res,200,{orderId:order.id,emailSent:true,customerEmailSent});
    } catch(e) { return send(res,400,{error:e.message}); }
  }
  if (p === '/api/stripe/create-session' && m === 'POST') {
    if (!stripe || !process.env.STRIPE_PUBLISHABLE_KEY) return send(res,503,{error:'Cheile Stripe nu sunt configurate pe server.'});
    if (!mailReady()) return send(res,503,{error:'Comenzile sunt dezactivate momentan: configurează e-mailul firmei pe server.'});
    const b=parseJSON(await body(req,100000));if(!b)return send(res,400,{error:'Datele comenzii nu sunt valide.'});
    try {
      if (!/^[\w-]{8,100}$/.test(String(b.clientOrderId||''))) throw new Error('Numărul comenzii nu este valid.');
      const order={id:String(b.clientOrderId),...safeOrder(u&&u.id,b.customer,b.items,b.shippingMethod,'Card bancar (Stripe)','În așteptarea plății')};
      if(u)saveCustomerProfile(u.id,order.customer);
      const line_items=order.items.map(i=>({quantity:i.q,price_data:{currency:'ron',unit_amount:Math.round(i.price*100),product_data:{name:i.name+(i.size?` — ${i.size}`:'')}}}));
      if(order.shippingFee>0)line_items.push({quantity:1,price_data:{currency:'ron',unit_amount:Math.round(order.shippingFee*100),product_data:{name:`Livrare — ${order.shippingMethodName}`}}});
      const session=await stripe.checkout.sessions.create({mode:'payment',ui_mode:'form',billing_address_collection:'auto',phone_number_collection:{enabled:false},automatic_tax:{enabled:false},submit_type:'auto',locale:'ro',saved_payment_method_options:{payment_method_save:'enabled'},integration_identifier:'custom_embedded_web_0001',payment_method_types:['card'],customer_creation:'always',customer_email:order.customer.email,line_items,...(process.env.STRIPE_CHECKOUT_INVOICES==='true'?{invoice_creation:{enabled:true,invoice_data:{metadata:{orderId:order.id}}}}:{}),metadata:{uid:u?u.id:'',orderId:order.id},return_url:`${SITE_URL}/?stripe_session={CHECKOUT_SESSION_ID}#stripe-success`},{idempotencyKey:`${u?u.id:'guest'}-${order.id}`});
      db.prepare('INSERT OR REPLACE INTO docs VALUES(?,?,?)').run('stripe_sessions',session.id,JSON.stringify({uid:u?u.id:null,order}));
      res.setHeader('Cache-Control','no-store');
      return send(res,200,{client_secret:session.client_secret,publishable_key:process.env.STRIPE_PUBLISHABLE_KEY});
    } catch(e) { console.error('Stripe checkout could not be created:',e.message);return send(res,400,{error:e.message||'Nu am putut deschide pagina Stripe.'}); }
  }
  if (p === '/api/stripe/confirm' && m === 'GET') {
    if (!stripe) return send(res,503,{error:'Stripe nu este configurat.'});
    try { const id=url.searchParams.get('session_id');if(!id)return send(res,400,{error:'Lipsește referința plății.'});const draftRow=db.prepare("SELECT data FROM docs WHERE coll='stripe_sessions' AND id=?").get(id);if(!draftRow)return send(res,404,{error:'Detaliile comenzii nu au fost găsite.'});const draft=JSON.parse(draftRow.data);if(draft.uid&&(!u||draft.uid!==u.id))return send(res,403,{error:'Plata aparține altui cont.'});const session=await stripe.checkout.sessions.retrieve(id);const result=await finishStripeSession(session);return send(res,200,{orderId:result.order.id,emailSent:result.emailSent,customerEmailSent:result.customerEmailSent}); }
    catch(e) { console.error('Stripe payment confirmation failed:',e.message);return send(res,400,{error:e.message}); }
  }
  if (p === '/api/stripe/webhook' && m === 'POST') {
    if (!stripe || !process.env.STRIPE_WEBHOOK_SECRET) return send(res,503,{error:'Webhook-ul Stripe nu este configurat.'});
    try { const raw=await body(req,2e6),event=stripe.webhooks.constructEvent(raw,req.headers['stripe-signature'],process.env.STRIPE_WEBHOOK_SECRET);if(event.type==='checkout.session.completed'){const result=await finishStripeSession(event.data.object);if(!result.emailSent||!result.customerEmailSent)throw new Error('Order email delivery is pending.');}return send(res,200,{received:true}); }
    catch(e) { console.error('Stripe webhook error:',e.message);return send(res,400,{error:'Webhook invalid.'}); }
  }
  if (p === '/api/upload' && m === 'POST') {
    if (!u || !u.admin) return send(res, 403, { error: 'Admins only' });
    const ext = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' }[req.headers['content-type']];
    if (!ext) return send(res, 400, { error: 'Use a JPG, PNG, WebP or GIF image.' });
    let buf; try { buf = await body(req, 5 * 1024 * 1024); } catch { return send(res, 413, { error: 'Image too large (max 5 MB).' }); }
    const f = crypto.randomBytes(12).toString('hex') + ext; fs.writeFileSync(path.join(UP, f), buf);
    return send(res, 200, { url: '/uploads/' + f });
  }
  if (p === '/api/c' && m === 'GET') {
    const coll = url.searchParams.get('path'); if (!okName(coll) || !allowed(u, 'read', coll, null)) return send(res, 403, { error: 'Not allowed' });
    return send(res, 200, db.prepare('SELECT id,data FROM docs WHERE coll=?').all(coll).map(r => ({ id: r.id, data: JSON.parse(r.data) })));
  }
  if (p === '/api/d') {
    const full = url.searchParams.get('path') || '', i = full.lastIndexOf('/'), coll = full.slice(0, i), id = full.slice(i + 1);
    if (i < 1 || !okName(full) || !id) return send(res, 400, { error: 'Bad path' });
    if (!allowed(u, m === 'GET' ? 'read' : 'write', coll, id)) return send(res, 403, { error: 'Not allowed' });
    const row = db.prepare('SELECT data FROM docs WHERE coll=? AND id=?').get(coll, id);
    if (m === 'GET') return send(res, 200, row ? { exists: true, data: JSON.parse(row.data) } : { exists: false });
    if (m === 'DELETE') { db.prepare('DELETE FROM docs WHERE coll=? AND id=?').run(coll, id); return send(res, 200, {}); }
    let d; try { d = JSON.parse((await body(req, 1e6)).toString()); } catch { return send(res, 400, { error: 'Bad JSON' }); }
    if (m === 'PATCH' && row) d = { ...JSON.parse(row.data), ...d };
    if (m === 'PUT' || m === 'PATCH') { if(coll==='products'&&d.gender!==undefined&&!['Women','Men','Unisex'].includes(d.gender))return send(res,400,{error:'Destinație invalidă.'}); db.prepare('INSERT OR REPLACE INTO docs VALUES(?,?,?)').run(coll, id, JSON.stringify(d)); return send(res, 200, {}); }
  }
  send(res, 404, { error: 'Not found' });
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml' };
function serve(req, res, url) {
  let rel = decodeURIComponent(url.pathname); if (rel === '/') rel = '/index.html';
  const base = rel.startsWith('/uploads/') ? UP : PUB, file = path.join(base, rel.startsWith('/uploads/') ? rel.slice(9) : rel);
  if (!file.startsWith(base + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' });
  fs.createReadStream(file).pipe(res);
}

http.createServer(async (req, res) => {
  try { const url = new URL(req.url, 'http://x'); return url.pathname.startsWith('/api/') ? await api(req, res, url, session(req)) : serve(req, res, url); }
  catch (e) { console.error(e); if (!res.headersSent) send(res, 500, { error: 'Server error' }); }
}).listen(PORT, () => console.log(`Stegals running at http://localhost:${PORT}`));
