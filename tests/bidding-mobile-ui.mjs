import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {pbkdf2Sync} from 'node:crypto';
import {mkdirSync} from 'node:fs';
import {adminFixture,vendorProfile,riderProfile} from './admin-fixture.mjs';
import {configuredRoute} from './rider-route-fixture.mjs';
import {newTransport} from '../web/lifecycle.mjs';
const f=await adminFixture({envOverrides:{SENDRACK_BIDDING_ENABLED:'true'}}),browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
try{
 const vendor=await f.account('vendor',vendorProfile),rider=await f.account('rider',riderProfile),other=await f.account('rider',{...riderProfile,phone:'08077778888',fullName:'Second rider'});
 for(const r of [rider,other])await f.server.database.prepare("UPDATE rider_profiles SET identity_status='approved',identity_format=4 WHERE id=?").run(r.profile.id);
 const fields={sender:'Ada Store',recipient:'Customer',phone:'08011112222',description:'Clothes parcel',origin:'Zaria',originState:'Kaduna',destination:'Zaria',destinationState:'Kaduna',address:'Delivery street',deliveryType:'intrastate',deliveryFee:'1000'};
 const routeId=await configuredRoute(f,fields,[rider,other]);
 const created=await f.api('/api/v3/shipments',{...newTransport(fields,'Ada Store'),routeId},{token:vendor.token});assert.equal(created.status,201);const shipment={...await created.json(),synced:true,dirty:false};
 const errors=[];
 async function mobile(role,auth){
  const context=await browser.newContext({viewport:{width:390,height:844}}),salt='bidding-ui',pin={salt,hash:pbkdf2Sync('724918',salt,210000,32,'sha256').toString('hex'),attempts:0,lockedUntil:0};
  await context.addInitScript(({role,auth,base,pin,shipment})=>{
   window.TrackShip={openUrl:url=>{window.lastCheckout=url;}};
   localStorage.setItem('trackship-v1',JSON.stringify({theme:role==='rider'?'dark':'light',lastRole:role,accounts:{[role]:auth.profile},deviceAccounts:{[role+':'+auth.profile.phone]:{role,profile:auth.profile,pin,connection:{base,token:auth.token,verified:true},shipments:role==='vendor'?[shipment]:[],jobs:[]}}}));
  },{role,auth,base:f.base,pin,shipment});
  const page=await context.newPage();page.on('pageerror',error=>{errors.push(error.message);console.log('UI error:',error.message);});page.on('console',message=>{if(message.type()==='error')console.log('Browser error:',message.text());});page.on('dialog',dialog=>dialog.accept());
  await page.goto(f.base+'/app');await page.locator('#loginPin').waitFor({timeout:10000}).catch(async error=>{console.log((await page.locator('body').innerText()).slice(0,1000));throw error;});await page.locator('#loginPin').fill('724918');await page.locator('#local-login button').click();await page.locator('.reference-home').waitFor();return page;
 }
 const sender=await mobile('vendor',vendor);
 await sender.locator('[data-open="'+shipment.id+'"]').first().click();
 await sender.getByRole('button',{name:'Delivery offers and payment',exact:true}).click();
 await sender.locator('#bid-open-form').waitFor();await sender.locator('#bid-amount').fill('1000');await sender.getByRole('button',{name:'Open price offers',exact:true}).click();await sender.getByRole('heading',{name:'Operator offers',exact:true}).waitFor();
 const driver=await mobile('rider',rider);
 await driver.getByRole('button',{name:'Review price / counter-offer',exact:true}).click();
 await driver.locator('#bid-counter-form').waitFor();await driver.locator('#bid-amount').fill('0');await driver.getByRole('button',{name:'Submit counter-offer',exact:true}).click();await driver.getByText('Enter a valid counter-offer.',{exact:true}).waitFor();
 let lost=true;await driver.route('**/api/v3/shipments/'+shipment.id+'/offers',async route=>{if(route.request().method()==='POST'&&lost){lost=false;await route.fetch();await route.abort('failed');}else await route.fallback();});
 await driver.locator('#bid-amount').fill('1200');await driver.getByRole('button',{name:'Submit counter-offer',exact:true}).click();
 await driver.getByText('Your offer:',{exact:false}).waitFor();
 await sender.getByRole('button',{name:'Refresh offers',exact:true}).click();await sender.getByRole('button',{name:'Review this offer',exact:true}).click();
 await sender.locator('#bid-accept-form input[type=checkbox]').check();await sender.getByRole('button',{name:'Lock this offer',exact:true}).click();await sender.getByRole('heading',{name:'Agreed delivery price',exact:true}).waitFor();
 await sender.getByLabel('Payment email',{exact:true}).fill('payer@example.com');await sender.getByRole('button',{name:/Pay agreed price/}).click();
 await sender.waitForFunction(()=>window.lastCheckout?.startsWith('https://checkout.paystack.com/'));
 await sender.getByRole('button',{name:"I've paid · check payment",exact:true}).click();await sender.getByText('Payment: paid.',{exact:false}).waitFor();
 const payment=await f.server.database.prepare('SELECT amount,status FROM payments WHERE shipment_id=?').get(shipment.id);assert.equal(payment.amount,120000);assert.equal(payment.status,'paid');
 assert.equal((await f.server.database.prepare('SELECT COUNT(*) AS n FROM shipment_offers WHERE shipment_id=?').get(shipment.id)).n,1);
 assert.equal((await f.server.database.prepare("SELECT COUNT(*) AS n FROM delivery_notifications WHERE shipment_id=? AND rider_id=? AND phase='ready'").get(shipment.id,other.profile.id)).n,0);
 // The private quote context and the existing dispatch feed must both hide the chosen delivery from another rider.
 const otherMeta=await f.api('/api/v3/shipments/'+shipment.id+'/bidding',undefined,{token:other.token});assert.equal(otherMeta.status,403);
 const board=await(await f.api('/api/v4/rider/offers',undefined,{token:other.token})).json();assert.equal(board.offers.some(o=>o.id===shipment.id),false);
 mkdirSync('artifacts/bidding-mobile',{recursive:true});await sender.screenshot({path:'artifacts/bidding-mobile/sender-paid.png',fullPage:true});
 await driver.getByRole('button',{name:'Refresh offers',exact:true}).click();await driver.getByText('Your total earning',{exact:true}).waitFor();
 assert.equal(await driver.evaluate(()=>document.documentElement.dataset.theme),'dark');
 await driver.screenshot({path:'artifacts/bidding-mobile/operator-selected.png',fullPage:true});
 await driver.getByRole('button',{name:'Go back',exact:true}).click();
 await driver.getByRole('button',{name:'View agreed price',exact:true}).waitFor();
 await driver.getByRole('button',{name:'Accept delivery',exact:true}).click();await driver.locator('#pickup-received').waitFor();
 await driver.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name:'Home',exact:true}).click();
 await driver.locator('[data-open="'+shipment.id+'"]').first().click();
 await driver.getByRole('button',{name:'Agreed delivery price',exact:true}).click();
 await driver.getByText('Your total earning',{exact:true}).waitFor();
 assert.equal(JSON.parse((await f.server.database.prepare('SELECT payload FROM shipments WHERE id=?').get(shipment.id)).payload).status,'Rider accepted');
 for(const page of [sender,driver]){
  for(const width of [390,820]){await page.setViewportSize({width,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);}
 }
 assert.deepEqual(errors,[]);console.log('PASS: real mobile sender opens bidding, rider counters, sender locks/pays/verifies exact price, selected operator sees earning, competing rider excluded, and responsive fit.');
}finally{await browser.close();await f.close();}
