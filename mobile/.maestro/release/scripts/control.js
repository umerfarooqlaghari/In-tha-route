// Test-data helper for the release-build flows: the local e2e API (:5075) and its test
// controls (:5076). Inputs come from runScript env (ACTION and what it needs).
var API = 'http://localhost:5075';
var CONTROL = 'http://localhost:5076';
var PASSWORD = 'E2ePass123';

function call(method, path, body, token) {
  var headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  var res = http.request(API + path, { method: method, headers: headers, body: body ? JSON.stringify(body) : method === 'GET' ? undefined : '{}' });
  if (res.status >= 400) throw new Error(method + ' ' + path + ' -> ' + res.status + ' ' + res.body);
  try {
    return JSON.parse(res.body);
  } catch (e) {
    return {};
  }
}
function control(path, email) {
  var res = http.get(CONTROL + path + '?email=' + encodeURIComponent(email));
  return JSON.parse(res.body);
}
function login(email) {
  return call('POST', '/api/auth/login', { email: email, password: PASSWORD }).tokens.accessToken;
}
function sleep(ms) {
  var end = Date.now() + ms;
  while (Date.now() < end) {}
}
function metres(aLat, aLng, bLat, bLng) {
  var r = function (d) { return (d * Math.PI) / 180; };
  var h = Math.pow(Math.sin(r(bLat - aLat) / 2), 2) + Math.cos(r(aLat)) * Math.cos(r(bLat)) * Math.pow(Math.sin(r(bLng - aLng) / 2), 2);
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}
/** Asks again every 3 s until check(driver) is true, or fails after SECONDS. */
function waitForDriver(email, seconds, check, what) {
  var d;
  for (var i = 0; i < seconds / 3; i++) {
    d = control('/driver', email);
    if (check(d)) return d;
    sleep(3000);
  }
  throw new Error('Timed out waiting for ' + what + '; driver is ' + JSON.stringify(d));
}

var action = ACTION;
if (action === 'driverAt') {
  // The server has the driver within 60 m of LAT,LNG (sent by the app).
  var lat = Number(LAT);
  var lng = Number(LNG);
  var d = waitForDriver(EMAIL, Number(SECONDS || 90), function (x) {
    return x.last_latitude != null && metres(Number(x.last_latitude), Number(x.last_longitude), lat, lng) < 60;
  }, 'position ' + lat + ',' + lng);
  output.at = d.last_location_at;
} else if (action === 'driverStatus') {
  waitForDriver(EMAIL, Number(SECONDS || 90), function (x) { return x.status === STATUS; }, 'status ' + STATUS);
} else if (action === 'endSignIn') {
  // The sign-in ends on the server while the app stays open (it is not signed out on the phone).
  control('/revoke', EMAIL);
} else if (action === 'driverOffline') {
  var t = login(EMAIL);
  call('PUT', '/api/driver/availability', { online: false }, t);
} else if (action === 'ownDriversReady') {
  // The restaurant uses its own drivers only. Ali waits at the restaurant, Bilal is ~4 miles away.
  var admin = login('admin@e2e.test');
  var orders = call('GET', '/api/admin/dashboard', null, admin).orders;
  for (var i = 0; i < orders.length; i++) {
    var o = orders[i];
    if (['delivered', 'cancelled', 'picked_up'].indexOf(o.status) >= 0) continue;
    call('POST', '/api/admin/orders/' + o.id + '/cancel', { reason: 'e2e reset' }, admin);
  }
  call('PATCH', '/api/restaurant/policy', { driverPolicy: 'own_drivers' }, login('rest@e2e.test'));
  var ali = login('own@e2e.test');
  call('PUT', '/api/driver/availability', { online: true }, ali);
  call('PUT', '/api/driver/location', { latitude: 51.4615, longitude: -0.3035 }, ali);
  var bilal = login('own2@e2e.test');
  call('PUT', '/api/driver/availability', { online: true }, bilal);
  call('PUT', '/api/driver/location', { latitude: 51.5, longitude: -0.22 }, bilal);
} else if (action === 'postAuto') {
  // A second order, chosen by Auto too, from the API. Outputs who got it.
  var rt = login('rest@e2e.test');
  var order = call('POST', '/api/restaurant/orders', {
    source: 'Just Eat', externalOrderId: '#AUTO' + String(Date.now()).slice(-5), customerName: 'Mia Test',
    customerPhone: '+441388436845', deliveryAddress: DELIVERY_ADDRESS, postcode: POSTCODE, prepMinutes: 20,
    dispatchType: 'own_driver', items: [],
  }, rt).order;
  output.driver = order.assignedDriverName;
} else {
  throw new Error('Unknown ACTION ' + action);
}
