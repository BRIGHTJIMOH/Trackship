import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
import {adminFixture,OWNER_PASSWORD,vendorProfile} from './admin-fixture.mjs';
import {newTransport} from '../web/lifecycle.mjs';
const f=await adminFixture({envOverrides:{SENDRACK_PAYMENT_JOBS_ENABLED:'true'}}),browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
try{
 const vendor=await f.account('vendor',vendorProfile),db=f.server.database,owner=(await db.prepare('SELECT owner_key FROM vendor_accounts WHERE id=?').get(vendor.profile.id)).owner_key;
 const shipment={...newTransport({sender:'Ada',recipient:'Customer',phone:'08011112222',description:'Parcel',origin:'Zaria',originState:'Kaduna',destination:'Zaria',destinationState:'Kaduna',address:'Test address',deliveryType:'intrastate',deliveryFee:'1000'},'Ada'),workflowVersion:3,status:'Created',custodian:'vendor',actors:{},payment:{status:'paid',amount:100000,reference:'SR-UI-REFUND',mode:'test'}};
 await db.prepare('INSERT INTO shipments(id,owner,public_hash,payload) VALUES(?,?,?,?)').run(shipment.id,owner,createHash('sha256').update(shipment.publicToken).digest('hex'),JSON.stringify(shipment));
 await db.prepare("INSERT INTO payments(reference,shipment_id,amount,mode,status,provider_id,created) VALUES(?,?,100000,'test','paid','1',?)").run('SR-UI-REFUND',shipment.id,Date.now());
 for(let i=0;i<31;i++)await db.prepare('INSERT INTO payments(reference,shipment_id,amount,mode,status,created) VALUES(?,?,?,?,?,?)').run('SR-UI-'+i,i===0?'<img src=x onerror=alert(1)>':randomUUID(),10000,i%2?'live':'test','pending',Date.now()-1000-i);
 const page=await browser.newPage({viewport:{width:1280,height:1000}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(f.base+'/admin/');await page.getByLabel('Password',{exact:true}).fill(OWNER_PASSWORD);await page.getByRole('button',{name:'Log in',exact:true}).click();
 await page.getByRole('navigation',{name:'Owner navigation'}).getByRole('button',{name:'Payments',exact:true}).click();
 await page.getByRole('heading',{name:'Payment movements',exact:true}).waitFor();assert.equal(await page.locator('tbody tr').count(),30);
 assert.equal(await page.locator('img[src=x]').count(),0);
 await page.getByRole('button',{name:'Next movements',exact:true}).click();await page.getByText('Page 2',{exact:true}).waitFor();assert.equal(await page.locator('tbody tr').count(),2);
 await page.getByLabel('Movement',{exact:true}).selectOption('payment');await page.getByLabel('Environment',{exact:true}).selectOption('test');await page.getByRole('button',{name:'Apply filters',exact:true}).click();await page.getByText('Page 1',{exact:true}).waitFor();
 const row=page.locator('tbody tr').filter({hasText:'SR-UI-REFUND'});await row.getByRole('button',{name:'Request refund',exact:true}).click();
 await page.getByLabel('Refund amount (NGN)',{exact:true}).fill('250.50');await page.getByLabel('Reason',{exact:true}).fill('Sender cancelled');
 await page.getByLabel('I understand this cancels the delivery and requests a refund.',{exact:true}).check();
 const requests=[];let first=true;
 await page.route('**/api/admin/payments/SR-UI-REFUND/refunds',async route=>{
  requests.push(route.request().postDataJSON());const response=await route.fetch();
  if(first){first=false;await route.abort('failed');}else await route.fulfill({response});
 });
 await page.getByRole('button',{name:'Submit refund request',exact:true}).click();
 await page.getByText('The request outcome is uncertain.',{exact:false}).waitFor();
 assert.equal(await page.getByLabel('Refund amount (NGN)',{exact:true}).getAttribute('readonly'),'');
 await page.getByRole('button',{name:'Retry same refund request',exact:true}).click();
 await page.getByRole('status').filter({hasText:'Refund request recorded'}).waitFor();
 assert.equal(requests.length,2);assert.equal(requests[0].requestKey,requests[1].requestKey);assert.equal(requests[0].amountKobo,25050);
 assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM payment_refunds').get()).n,1);
 assert.equal(JSON.parse((await db.prepare('SELECT payload FROM shipments WHERE id=?').get(shipment.id)).payload).status,'Cancelled');
 await page.getByLabel('Movement',{exact:true}).selectOption('refund');await page.getByRole('button',{name:'Apply filters',exact:true}).click();await page.locator('tbody tr').filter({hasText:'ready'}).waitFor();
 await page.locator('#notice.show').waitFor({state:'hidden'});
 mkdirSync('artifacts/payment-admin',{recursive:true});await page.screenshot({path:'artifacts/payment-admin/desktop.png',fullPage:true});
 await page.getByRole('button',{name:'Switch to dark mode',exact:true}).click();
 for(const width of [820,390]){
  await page.setViewportSize({width,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  assert.equal(await page.evaluate(()=>document.documentElement.dataset.consoleTheme),'dark');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 }
 await page.screenshot({path:'artifacts/payment-admin/mobile-dark.png',fullPage:true});assert.deepEqual(errors,[]);
 console.log('PASS: owner reporting filters/pagination, escaped records, idempotent refund retry after lost response, cancelled dispatch, and desktop/mobile dark fit.');
}finally{await browser.close();await f.close();}
