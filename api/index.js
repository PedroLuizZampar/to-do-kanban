'use strict';

// Entrada da função serverless na Vercel: todo /api/* é reescrito para cá (vercel.json)
// e o Express trata as rotas normalmente. O frontend (client/) é servido pela CDN.
module.exports = require('../server/app');
