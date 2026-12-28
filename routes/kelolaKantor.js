const express = require('express');
const router = express.Router();
const kelolaKantorController = require('../controllers/kelolaKantorController');
const { harusAdmin } = require('../middlewares/auth.middleware');

router.get('/', harusAdmin, kelolaKantorController.index);
router.post('/tambah', harusAdmin, kelolaKantorController.tambahKantor);
router.post('/nonaktifkan', harusAdmin, kelolaKantorController.nonaktifkanKantor);

module.exports = router;
