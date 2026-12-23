import assert from "node:assert/strict";
import {test} from "node:test";
import {annualPrice,computePeriodAmount} from "../src/lib/maintenance-plans/billing";
import {validOption} from "../src/lib/maintenance-plans/options";
import {getStripeClient} from "../src/lib/stripe/client";
import {prisma} from "../src/lib/prisma";
import {createEnrollmentSubscription,syncTemplateToStripe} from "../src/lib/maintenance-plans/stripe-sync";

test("included zones and extra zones are annual",()=>{
  const plan={basePrice:399,includedZones:8,extraZonePrice:33};
  assert.equal(annualPrice(plan,4),399);
  assert.equal(annualPrice(plan,8),399);
  assert.equal(annualPrice(plan,10),465);
  assert.equal(computePeriodAmount(465,"MONTHLY"),38.75);
  assert.equal(computePeriodAmount(465,"QUARTERLY"),116.25);
  assert.equal(computePeriodAmount(465,"MULTI_YEAR_UPFRONT",2),930);
  assert.equal(computePeriodAmount(599,"MONTHLY"),49.92);
  assert.equal(validOption({...plan,saleCommission:-1}),false);
  assert.equal(validOption({...plan,includedZones:1.5}),false);
});

test("Stripe uses installment cents, overrides outdated price IDs and supplies saved card",async t=>{
  process.env.STRIPE_SECRET_KEY="sk_test_mock_only";
  const stripe=getStripeClient();
  const template={id:"example",basePrice:465,durationYears:1,stripeProductId:"prod_mock",
    stripePriceIds:{MONTHLY:"wrong"},allowedBillingFrequencies:["MONTHLY","QUARTERLY","ANNUAL"]};
  const db={maintenancePlanTemplate:{findUnique:async()=>template,update:async()=>template}} as unknown as typeof prisma;
  const prices:number[]=[];
  t.mock.method(stripe.prices,"create",async (data:{unit_amount:number})=>{
    prices.push(data.unit_amount);
    return {id:"price_"+data.unit_amount};
  });
  const result=await syncTemplateToStripe("example",15,db);
  assert.deepEqual(prices,[4000,12000,48000]);
  assert.equal(result?.priceIds.MONTHLY,"price_4000");
  t.mock.method(stripe.subscriptions,"create",async (data:{default_payment_method:string;payment_behavior:string;items:{price:string}[]},opts:{idempotencyKey:string})=>{
    assert.equal(data.default_payment_method,"pm_mock");
    assert.equal(data.payment_behavior,"error_if_incomplete");
    assert.equal(data.items[0].price,"price_4000");
    assert.equal(opts.idempotencyKey,"plan-enrollment-enr");
    return {id:"sub_mock"};
  });
  const sub=await createEnrollmentSubscription({enrollmentId:"enr",stripeCustomerId:"cus_mock",priceId:"price_4000",paymentMethodId:"pm_mock"});
  assert.equal(sub.id,"sub_mock");
});
