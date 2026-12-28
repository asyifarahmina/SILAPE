const { PrismaClient } = require('@prisma/client');
const { progresPeriode } = require('../services/alurPenilaian');
const prisma = new PrismaClient();

// Data yang membuat periode dianggap "sudah terpakai" sehingga tidak boleh dihapus
const HITUNG_PEMAKAIAN = {
    _count: {
        select: { pengguna: true, penugasanKantor: true, penilaian: true, konfigurasiBobot: true, riwayatApproval: true }
    }
};
const masihKosong = (p) => Object.values(p._count).every((n) => n === 0);

const tolak = (res, kode, message) => res.status(kode).json({ success: false, message });

exports.index = async (req, res) => {
    try {
        const rows = await prisma.periodePenilaian.findMany({
            orderBy: [
                { tahun: 'desc' },
                { semester: 'desc' }
            ],
            include: HITUNG_PEMAKAIAN
        });

        const periodes = await Promise.all(rows.map(async (p) => ({
            ...p,
            bolehHapus: !p.statusAktif && !p.diarsipkanPada && masihKosong(p),
            progres: p.diarsipkanPada ? null : await progresPeriode(prisma, p.id)
        })));

        res.render('admin/kelolaPeriode', {
            title: 'Kelola Periode Penilaian',
            user: req.session.user || 'ADMIN',
            periodes
        });
    } catch (error) {
        console.error(error);
        res.status(500).send('Error loading page: ' + error.message);
    }
};

exports.tambah = async (req, res) => {
    try {
        const t = Number(req.body?.tahun);
        const s = Number(req.body?.semester);

        if (!Number.isInteger(t) || t < 2000 || t > 2100) {
            return tolak(res, 400, 'Tahun tidak valid.');
        }
        if (![1, 2].includes(s)) {
            return tolak(res, 400, 'Semester harus 1 (Ganjil) atau 2 (Genap).');
        }

        const namaPeriode = `${t} Semester ${s}`;
        const exist = await prisma.periodePenilaian.findUnique({
            where: { tahun_semester: { tahun: t, semester: s } }
        });
        if (exist) {
            return tolak(res, 409, `Periode ${namaPeriode} sudah ada. Satu semester hanya boleh memiliki satu periode.`);
        }

        await prisma.periodePenilaian.create({
            data: {
                tahun: t,
                semester: s,
                namaPeriode,
                statusAktif: false, // Default tidak aktif
                dibuatOlehUsername: req.session.user?.username
            }
        });

        res.json({ success: true });
    } catch (error) {
        // Dua admin menyimpan bersamaan: ditangkap unique constraint (tahun, semester)
        if (error.code === 'P2002') {
            return tolak(res, 409, 'Periode untuk semester tersebut sudah ada.');
        }
        console.error(error);
        tolak(res, 500, 'Gagal menambahkan periode.');
    }
};

exports.aktifkan = async (req, res) => {
    try {
        const id = Number.parseInt(req.params.id, 10);
        const periode = Number.isFinite(id)
            ? await prisma.periodePenilaian.findUnique({ where: { id } })
            : null;
        if (!periode) return tolak(res, 404, 'Periode tidak ditemukan.');
        if (periode.diarsipkanPada) {
            return tolak(res, 409, 'Periode sudah diarsipkan dan tidak dapat diaktifkan kembali.');
        }

        // Satu statement agar tidak pernah ada dua periode aktif walau diklik bersamaan
        await prisma.$executeRaw`
            UPDATE periode_penilaian
            SET statusAktif = (id = ${id}), diubahPada = ${new Date()}
            WHERE diarsipkanPada IS NULL AND (statusAktif = 1 OR id = ${id})`;

        res.json({ success: true });
    } catch (error) {
        console.error(error);
        tolak(res, 500, 'Gagal mengaktifkan periode.');
    }
};

// Tandai periode selesai -> terkunci permanen sebagai arsip
exports.arsipkan = async (req, res) => {
    try {
        const id = Number.parseInt(req.params.id, 10);
        const periode = Number.isFinite(id)
            ? await prisma.periodePenilaian.findUnique({ where: { id } })
            : null;
        if (!periode) return tolak(res, 404, 'Periode tidak ditemukan.');
        if (periode.diarsipkanPada) return tolak(res, 409, 'Periode sudah diarsipkan.');

        const progres = await progresPeriode(prisma, id);
        if (!progres.selesai) {
            return tolak(res, 409,
                `Periode belum selesai: ${progres.approved} dari ${progres.total} kantor sudah di-approve.`);
        }

        await prisma.periodePenilaian.update({
            where: { id },
            data: {
                statusAktif: false,
                diarsipkanPada: new Date(),
                diarsipkanOlehUsername: req.session.user?.username
            }
        });

        res.json({ success: true });
    } catch (error) {
        console.error(error);
        tolak(res, 500, 'Gagal mengarsipkan periode.');
    }
};

// Hanya untuk periode salah input yang belum pernah dipakai sama sekali
exports.hapus = async (req, res) => {
    try {
        const id = Number.parseInt(req.params.id, 10);
        const periode = Number.isFinite(id)
            ? await prisma.periodePenilaian.findUnique({ where: { id }, include: HITUNG_PEMAKAIAN })
            : null;
        if (!periode) return tolak(res, 404, 'Periode tidak ditemukan.');
        if (periode.diarsipkanPada) return tolak(res, 409, 'Periode arsip tidak dapat dihapus.');
        if (periode.statusAktif) return tolak(res, 409, 'Periode aktif tidak dapat dihapus.');
        if (!masihKosong(periode)) {
            return tolak(res, 409, 'Periode sudah memiliki data (tim, penugasan, bobot, atau penilaian) sehingga tidak dapat dihapus.');
        }

        await prisma.periodePenilaian.delete({ where: { id } });
        res.json({ success: true });
    } catch (error) {
        console.error(error);
        tolak(res, 500, 'Gagal menghapus periode.');
    }
};
