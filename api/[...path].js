'use strict';
// Same API as api/index.js. If Vercel serves /api/anything/here through this file, it just hands over to index.js.
module.exports = require('./index.js');
