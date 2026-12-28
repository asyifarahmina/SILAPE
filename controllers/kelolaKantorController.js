const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

exports.index = async (req, res) => {
  try {
    // 1. Cari Periode Aktif
    const activePeriod = await prisma.periodePenilaian.findFirst({
      where: { statusAktif: true }
    });

    // Jika tidak ada periode aktif diset, handling error atau tampilkan kosong
    if (!activePeriod) {
      // Bisa render dengan data kosong, atau tampilkan pesan
      return res.render('admin/kelolaKantor', {
        title: 'Kelola Kantor Tim',
        user: req.session.user || 'ADMIN',
        dataTim: [],
        activePeriode: null
      });
    }

    // 2. Ambil Akun Tim (Pengguna dengan Role TIM/TimKode)
    // Asumsi: Tim didefinisikan oleh field timKode (TIM1..TIM10) atau peran TIMPENILAI
    // Kita filter yg punya timKode
    const timList = await prisma.pengguna.findMany({
      where: {
        timKode: { not: null },
        periodeId: activePeriod.id,
        statusAktif: true
      },
      include: {
        penugasanKantor: {
          where: {
            periodeId: activePeriod.id,
            statusAktif: true
          },
          include: {
            kantor: true
          }
        }
      },
      orderBy: {
        timKode: 'asc'
      }
    });

    // Kantor yang sudah mulai dinilai tidak boleh dinonaktifkan
    const dinilai = await prisma.penilaian.findMany({
      where: { periodeId: activePeriod.id },
      select: { kantorId: true },
      distinct: ['kantorId']
    });
    const idDinilai = new Set(dinilai.map(p => p.kantorId));

    // 3. Mapping data untuk View
    const dataTim = timList.map(tim => ({
      // timKode misal "TIM1", "TIM2"
      // Kita bisa format jadi "TIM 1" dengan spasi jika perlu, atau biarkan raw
      nama: formatTimName(tim.timKode),
      kode: tim.timKode,
      username: tim.username,
      jumlah: tim.penugasanKantor.length,
      kantor: tim.penugasanKantor
        .filter(p => p.kantor)
        .map(p => ({
          id: p.kantor.id, // dipakai untuk nonaktifkan
          nama: p.kantor.nama,
          terkunci: idDinilai.has(p.kantor.id)
        }))
    }));

    res.render('admin/kelolaKantor', {
      title: 'Kelola Kantor Tim',
      user: req.session.user || 'ADMIN',
      dataTim,
      activePeriode: activePeriod
    });

  } catch (error) {
    console.error('ERROR kelolaKantorController:', error);
    res.status(500).send('Gagal memuat halaman: ' + error.message);
  }
};

exports.tambahKantor = async (req, res) => {
  try {
    // timNama misal "TIM 1"
    const { timNama, namaKantor } = req.body;

    // 1. Cek Periode Aktif
    const activePeriod = await prisma.periodePenilaian.findFirst({
      where: { statusAktif: true }
    });
    if (!activePeriod) {
      return res.status(400).json({ success: false, message: 'Tidak ada periode aktif.' });
    }

    const nama = String(namaKantor || '').trim();
    if (!nama || !timNama) {
      return res.status(400).json({ success: false, message: 'Tim dan nama kantor wajib diisi.' });
    }

    // 2. Cari tim milik periode aktif (kode tim yang sama bisa ada di periode lain)
    const tim = await prisma.pengguna.findFirst({
      where: {
        timKode: String(timNama).replace(/\s/g, ''), // "TIM 1" -> "TIM1"
        periodeId: activePeriod.id,
        statusAktif: true
      }
    });

    if (!tim) {
      return res.status(404).json({ success: false, message: 'Tim tidak ditemukan di periode aktif.' });
    }

    const sudahDitugaskan = await prisma.penugasanKantorAkun.findFirst({
      where: { periodeId: activePeriod.id, statusAktif: true, kantor: { nama } },
      include: { akun: true }
    });
    if (sudahDitugaskan) {
      return res.status(409).json({
        success: false,
        message: `Kantor ini sudah ditugaskan ke ${formatTimName(sudahDitugaskan.akun.timKode)} di periode aktif.`
      });
    }

    // 3. Pakai ulang data master kantor yang sudah ada agar riwayat antar periode tetap tersambung
    const kantorId = await prisma.$transaction(async (tx) => {
      const lama = await tx.kantor.findFirst({ where: { nama }, orderBy: { id: 'desc' } });
      const kantor = lama
        ? await tx.kantor.update({ where: { id: lama.id }, data: { statusAktif: true, dihapusPada: null } })
        : await tx.kantor.create({ data: { nama, statusAktif: true } });

      // 4. Penugasan (Link ke Akun Tim & Periode)
      await tx.penugasanKantorAkun.upsert({
        where: { periodeId_kantorId: { periodeId: activePeriod.id, kantorId: kantor.id } },
        update: { akunUsername: tim.username, statusAktif: true, dihapusPada: null },
        create: { periodeId: activePeriod.id, kantorId: kantor.id, akunUsername: tim.username }
      });
      return kantor.id;
    });

    res.json({ success: true, kantorId });

  } catch (error) {
    console.error('ERROR tambahKantor:', error);
    res.status(500).json({ success: false, message: 'Gagal menambahkan kantor.' });
  }
};

// Helper untuk format display
function formatTimName(kode) {
  // TIM1 -> TIM 1
  // TIM10 -> TIM 10
  if (!kode) return "";
  return kode.replace("TIM", "TIM ");
}

// Data kantor tidak pernah dihapus permanen. Kantor hanya bisa dinonaktifkan,
// dan hanya selama belum ada penilaian di periode aktif.
exports.nonaktifkanKantor = async (req, res) => {
  try {
    const id = Number.parseInt(String(req.body?.kantorId ?? ''), 10);
    const kantor = Number.isFinite(id) ? await prisma.kantor.findUnique({ where: { id } }) : null;
    if (!kantor) {
      return res.status(404).json({ success: false, message: 'Kantor tidak ditemukan' });
    }

    const activePeriod = await prisma.periodePenilaian.findFirst({ where: { statusAktif: true } });
    const periodeId = activePeriod?.id ?? -1;

    const sudahDinilai = await prisma.penilaian.count({ where: { kantorId: id, periodeId } });
    if (sudahDinilai > 0) {
      return res.status(409).json({
        success: false,
        message: 'Kantor sudah memiliki penilaian di periode aktif sehingga tidak dapat dinonaktifkan.'
      });
    }

    const sekarang = new Date();
    await prisma.$transaction([
      prisma.penugasanKantorAkun.updateMany({
        where: { kantorId: id, periodeId },
        data: { statusAktif: false, dihapusPada: sekarang }
      }),
      prisma.kantor.update({ where: { id }, data: { statusAktif: false, dihapusPada: sekarang } })
    ]);

    return res.json({ success: true });
  } catch (error) {
    console.error('ERROR nonaktifkanKantor:', error);
    return res.status(500).json({ success: false, message: 'Gagal menonaktifkan kantor.' });
  }
};
