const { parse } = require('../middleware/validate');
const ads = require('../services/ads.service');
const AppError = require('../utils/AppError');
const v = require('../validators/app.validator');

// Admin (web Ads Manager) -----------------------------------------------------------------

/** Every ad and the screens ads can be placed on. */
async function list(req, res) {
  res.json(await ads.listForAdmin());
}

/** The image or video, sent as raw bytes with its own Content-Type. */
async function uploadMedia(req, res) {
  res.status(201).json(await ads.saveMedia(req.body, req.get('content-type'), req.user.id));
}

async function create(req, res) {
  res.status(201).json({ ad: await ads.create(parse(v.adCreateSchema, req.body), req.user.id) });
}

async function update(req, res) {
  res.json({ ad: await ads.update(parse(v.uuidSchema, req.params.id), parse(v.adUpdateSchema, req.body)) });
}

async function remove(req, res) {
  await ads.remove(parse(v.uuidSchema, req.params.id));
  res.json({ ok: true });
}

/** Merchants and drivers by name or email, to show an ad to one person. */
async function searchUsers(req, res) {
  res.json({ users: await ads.searchUsers(parse(v.adUserSearchSchema, req.query).q) });
}

// Apps ------------------------------------------------------------------------------------

/** The ads this merchant or driver should see now, with the screens each one goes on. */
async function mine(req, res) {
  res.json({ ads: await ads.forUser(req.user) });
}

/**
 * An ad's image or video. Public (the apps load it like any picture) and served in parts
 * when asked (Range), which iPhones need to play a video.
 */
async function media(req, res) {
  const file = await ads.mediaFile(req.params.id);
  if (!file) throw new AppError(404, 'AD_NOT_FOUND', 'Ad not found.');
  const data = Buffer.from(file.data);
  res.set({
    'Content-Type': file.mime_type,
    'Accept-Ranges': 'bytes',
    // The address carries the file id (?v=), so a replaced image or video gets a new one.
    'Cache-Control': 'public, max-age=86400',
    'Cross-Origin-Resource-Policy': 'cross-origin',
  });
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.get('range') || '');
  if (!range || (range[1] === '' && range[2] === '')) return res.send(data);
  let start = range[1] === '' ? data.length - Number(range[2]) : Number(range[1]);
  let end = range[1] === '' || range[2] === '' ? data.length - 1 : Number(range[2]);
  start = Math.max(0, start);
  end = Math.min(end, data.length - 1);
  if (start > end) {
    res.set('Content-Range', `bytes */${data.length}`);
    return res.status(416).end();
  }
  res.status(206).set('Content-Range', `bytes ${start}-${end}/${data.length}`);
  return res.send(data.subarray(start, end + 1));
}

module.exports = { list, uploadMedia, create, update, remove, searchUsers, mine, media };
