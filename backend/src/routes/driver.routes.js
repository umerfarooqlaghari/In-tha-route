const express = require('express');

const c = require('../controllers/driver.controller');
const { ROLES } = require('../constants/roles');
const authenticate = require('../middleware/authenticate');
const authorize = require('../middleware/authorize');
const approved = require('../middleware/requireApprovedDriver');
const h = require('../utils/asyncHandler');

// All routes: signed-in drivers only, acting on their own data.
const router = express.Router();
router.use(authenticate, authorize(ROLES.DRIVER));

router.get('/dashboard', h(c.dashboard)); // batch, pool, earnings, documents
router.post('/documents/:id/upload', h(c.uploadDocument)); // KYC photo, PDF or Word file (open to pending drivers)
router.get('/documents/:id/file', h(c.documentFile)); // the driver's own uploaded file

// Everything below needs an approved driver.
router.put('/availability', approved, h(c.setAvailability)); // online / offline
router.get('/history', approved, h(c.orderHistory)); // past deliveries and pay
router.put('/location', approved, h(c.updateLocation)); // GPS position while the app is open
router.delete('/location', approved, h(c.clearLocation)); // the driver turned location off
router.post('/batch/accept', approved, h(c.acceptBatch));
router.post('/batch/decline', approved, h(c.declineBatch));
router.post('/batch/advance', approved, h(c.advanceStop)); // "Picked up" / "Delivered"
router.post('/batch/leave-at-door', approved, h(c.leaveAtDoor)); // customer didn't answer: photo, then delivered
router.post('/batch/next', approved, h(c.nextBatch)); // "Find new orders" / "Refresh"
router.post('/pool/:id/add', approved, h(c.addPoolOrder)); // add a pool order to my route
router.post('/pool-group/add', approved, h(c.addPoolGroup)); // take a double or triple delivery in one go
router.post('/pool-group/reject', approved, h(c.rejectPoolGroup)); // remove a double or triple from my pool only
router.post('/pool/:id/reject', approved, h(c.rejectPoolOrder)); // remove a pool order from my pool only
router.post('/orders/:id/cancel', approved, h(c.cancelOrder)); // hand back an order within 2 min of accepting
router.get('/orders/:id/receipt', approved, h(c.orderReceipt)); // receipt photo of an order in my run

module.exports = router;
