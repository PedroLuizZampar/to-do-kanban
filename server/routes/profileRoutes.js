const express = require('express');
const router = express.Router();
const multer = require('multer');
const { auth } = require('../middleware/auth');
const profileController = require('../controllers/profileController');

// Upload em memória para salvar no banco como blob
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

// Todas as rotas exigem autenticação
router.use(auth);

// Atualizar perfil (username/email/senha)
router.put('/', profileController.updateProfile);

// Upload de avatar
router.post('/avatar', upload.single('avatar'), profileController.uploadAvatar);

// Remover avatar
router.delete('/avatar', profileController.deleteAvatar);

// Obter avatar atual do usuário autenticado (stream do banco)
router.get('/avatar', profileController.getOwnAvatar);

// Token pessoal do MCP (integração com Claude e outros clientes MCP)
router.get('/mcp-token', profileController.getMcpTokenStatus);
router.post('/mcp-token', profileController.createMcpToken);
router.delete('/mcp-token', profileController.revokeMcpToken);

// Conexões OAuth autorizadas (ex.: Claude conectado pelo login)
const oauth = require('../mcp/oauth');
router.get('/mcp-connections', async (req, res, next) => {
  try { res.json(await oauth.listConnections(req.userId)); } catch (e) { next(e); }
});
router.delete('/mcp-connections/:clientId', async (req, res, next) => {
  try { await oauth.revokeConnection(req.userId, req.params.clientId); res.status(204).end(); } catch (e) { next(e); }
});

// Excluir conta
router.delete('/', profileController.deleteAccount);

module.exports = router;
