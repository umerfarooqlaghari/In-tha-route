const express = require('express');

const c = require('../controllers/admin.controller');
const { ROLES } = require('../constants/roles');
const authenticate = require('../middleware/authenticate');
const authorize = require('../middleware/authorize');
const h = require('../utils/asyncHandler');

// All routes: admin only.
const router = express.Router();
router.use(authenticate, authorize(ROLES.ADMIN));

router.get('/dashboard', h(c.dashboard)); // live orders, totals, drivers, restaurants, pricing
router.put('/pricing', h(c.updatePricing)); // fees, payouts, batching rules
router.post('/drivers/:id/approve', h(c.approveDriver));
router.post('/drivers/:id/reject', h(c.rejectDriver));
router.post('/drivers/:id/reset-password', h(c.resetDriverPassword)); // new temporary password, shown once
// Who delivers is the merchant's own choice (PATCH /api/restaurant/policy); admins can't change it.
router.patch('/restaurants/:id/fee', h(c.updateRestaurantFee)); // this merchant's own per-delivery fee (null: standard)
router.patch('/restaurants/:id/status', h(c.updateRestaurantStatus)); // disable / enable the merchant's account
router.post('/restaurants/:id/reset-password', h(c.resetRestaurantPassword)); // new temporary password, shown once
router.post('/restaurants/:id/credits', h(c.adjustRestaurantCredits)); // add or remove credits by hand
// Ads Manager: ads shown in the apps on the screens chosen for each ad.
const ads = require('../controllers/ads.controller');
router.get('/ads', h(ads.list));
router.get('/ads/users', h(ads.searchUsers)); // merchants and drivers, to show an ad to one person
router.post('/ads/media', h(ads.uploadMedia)); // raw image or video bytes; returns its file id
router.post('/ads', h(ads.create));
router.patch('/ads/:id', h(ads.update)); // any field, including deactivating
router.delete('/ads/:id', h(ads.remove));
router.get('/credits', h(c.creditActivity)); // credit activity across merchants
router.post('/orders/:id/cancel', h(c.cancelOrder)); // any order not delivered yet
router.post('/orders/:id/release', h(c.releaseOrder)); // take off the driver, back to the pool
router.get('/orders/:id/receipt', h(c.orderReceipt)); // the scanned receipt photo
router.get('/orders/:id/delivery-photo', h(c.deliveryPhoto)); // driver's photo: order left at the door
router.get('/kyc-documents/:id/file', h(c.documentFile)); // uploaded photo
router.patch('/kyc-documents/:id/expiry', h(c.updateDocumentExpiry)); // when the document runs out

module.exports = router;
