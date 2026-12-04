const test = require('node:test');
const assert = require('node:assert/strict');

const pricing = require('../src/services/pricing.service');

// The client's price table: £5 for the first 2 miles, then £0.19 per 0.1 mile (£1.90 a mile);
// the driver gets 80% of the 1st order in a run, 75% of the 2nd, 70% of the 3rd, ...
const config = {
  baseDistanceMiles: 2,
  baseRestaurantChargeGbp: 5,
  extraMileRestaurantChargeGbp: 1.9,
  maxBatchSize: 5,
  driverPayoutPercents: [80, 75, 70, 65, 60, 55, 50, 50],
};

test('up to 2 miles the merchant pays the minimum fee; beyond, £0.19 per 0.1 mile', () => {
  assert.equal(pricing.calculateOrderFinancials(config, 1.2, 1, 'open_platform').restaurantFeeGbp, 5);
  assert.equal(pricing.calculateOrderFinancials(config, 2, 1, 'open_platform').restaurantFeeGbp, 5);
  assert.equal(pricing.calculateOrderFinancials(config, 2.1, 1, 'open_platform').restaurantFeeGbp, 5.19);
  assert.equal(pricing.calculateOrderFinancials(config, 3, 1, 'open_platform').restaurantFeeGbp, 6.9);
  assert.equal(pricing.calculateOrderFinancials(config, 4.5, 1, 'open_platform').restaurantFeeGbp, 9.75);
});

test('the driver gets 80%, 75%, 70% ... of each order, by its place in the run', () => {
  const pay = (miles, position) => pricing.calculateOrderFinancials(config, miles, position, 'open_platform');
  assert.deepEqual(pay(1, 1), { restaurantFeeGbp: 5, driverPayoutGbp: 4, platformMarginGbp: 1 });
  assert.equal(pay(1, 2).driverPayoutGbp, 3.75);
  assert.equal(pay(1, 3).driverPayoutGbp, 3.5);
  // The share follows the whole charge, distance included: 70% of £6.90.
  assert.equal(pay(3, 3).driverPayoutGbp, 4.83);
  // Past the end of the list the last share repeats.
  assert.equal(pay(1, 12).driverPayoutGbp, 2.5);
});

test('a merchant\'s own fee replaces the minimum fee, and the driver share follows it', () => {
  const fin = pricing.calculateOrderFinancials(config, 1, 1, 'open_platform', 6);
  assert.deepEqual(fin, { restaurantFeeGbp: 6, driverPayoutGbp: 4.8, platformMarginGbp: 1.2 });
});

test('own-driver orders cost nothing and pay nothing', () => {
  assert.deepEqual(pricing.calculateOrderFinancials(config, 5, 1, 'own_driver'), {
    restaurantFeeGbp: 0,
    driverPayoutGbp: 0,
    platformMarginGbp: 0,
  });
});

test('the admin summary shows each place\'s share, pay and what the platform keeps', () => {
  const { tiers, simulations } = pricing.buildSummary(config);
  assert.deepEqual(tiers.slice(0, 3), [
    { position: 1, percent: 80, driverPayGbp: 4, platformKeepsGbp: 1 },
    { position: 2, percent: 75, driverPayGbp: 3.75, platformKeepsGbp: 1.25 },
    { position: 3, percent: 70, driverPayGbp: 3.5, platformKeepsGbp: 1.5 },
  ]);
  assert.equal(tiers.length, 5);
  const three = simulations.find((s) => s.orders === 3);
  assert.deepEqual(three, { orders: 3, restaurantsPayGbp: 15, driverEarnsGbp: 11.25, profitGbp: 3.75, driverShare: 0.75 });
});
