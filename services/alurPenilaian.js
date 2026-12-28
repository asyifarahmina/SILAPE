// Aturan alur penilaian per kantor (satu tim, satu periode):
// DRAFT -> SUBMIT -> APPROVED
//            |          |
//            +--> REJECTED (ditolak / approval dibatalkan) -> revisi -> SUBMIT -> ...

const DEFAULT_JUMLAH_KRITERIA = 16;

function ringkasStatusTim({ anggotaIds, penilaianList, jumlahKriteria }) {
  const target = jumlahKriteria || DEFAULT_JUMLAH_KRITERIA;
  const total = anggotaIds.length;
  const rows = anggotaIds
    .map((id) => penilaianList.find((p) => Number(p.anggotaId) === Number(id)))
    .filter(Boolean);

  const lengkap = rows.filter((p) => (p.detail || []).length >= target).length;
  const diajukan = rows.filter(
    (p) => ["SUBMIT", "APPROVED"].includes(p.status) && (p.detail || []).length >= target
  ).length;
  const disetujui = rows.filter((p) => p.status === "APPROVED").length;

  return {
    total,
    diajukan,
    semuaLengkap: total > 0 && lengkap === total,
    semuaDiajukan: total > 0 && diajukan === total,
    semuaDisetujui: total > 0 && disetujui === total,
    adaDitolak: rows.some((p) => p.status === "REJECTED"),
    sudahMulai: rows.length > 0,
  };
}

async function jumlahKriteriaPeriode(db, periodeId) {
  const config = await db.konfigurasiBobot.findFirst({
    where: { periodeId, statusAktif: true },
    include: { _count: { select: { bobotKriteria: true } } },
  });
  return config?._count?.bobotKriteria || DEFAULT_JUMLAH_KRITERIA;
}

// Berapa kantor yang sudah di-approve dari seluruh kantor yang ditugaskan
async function progresPeriode(db, periodeId) {
  const penugasan = await db.penugasanKantorAkun.findMany({
    where: { periodeId, statusAktif: true },
    include: { akun: { include: { anggotaTim: { where: { statusAktif: true }, select: { id: true } } } } },
  });
  const penilaian = await db.penilaian.findMany({
    where: { periodeId },
    select: { kantorId: true, akunUsername: true, anggotaId: true, status: true },
  });

  const approved = penugasan.filter((t) =>
    ringkasStatusTim({
      anggotaIds: t.akun.anggotaTim.map((a) => a.id),
      penilaianList: penilaian.filter(
        (p) => p.kantorId === t.kantorId && p.akunUsername === t.akunUsername
      ),
    }).semuaDisetujui
  ).length;

  return { total: penugasan.length, approved, selesai: penugasan.length > 0 && approved === penugasan.length };
}

// Kantor yang penilaiannya ditolak ketua dan belum diajukan ulang oleh anggota ini
// (periode aktif, penugasan masih berlaku)
async function kantorPerluRevisi(db, { akunUsername, anggotaId }) {
  if (!akunUsername || !anggotaId) return [];

  const penugasan = await db.penugasanKantorAkun.findMany({
    where: {
      akunUsername,
      statusAktif: true,
      kantor: { statusAktif: true },
      periode: { statusAktif: true },
    },
    include: { kantor: { select: { nama: true } } },
    orderBy: { kantor: { nama: "asc" } },
  });
  if (!penugasan.length) return [];

  const filter = {
    akunUsername,
    periodeId: { in: penugasan.map((p) => p.periodeId) },
    kantorId: { in: penugasan.map((p) => p.kantorId) },
  };
  const [ditolak, penolakan] = await Promise.all([
    db.penilaian.findMany({
      where: { ...filter, anggotaId: Number(anggotaId), status: "REJECTED" },
      select: { kantorId: true, periodeId: true },
    }),
    db.riwayatApproval.findMany({
      where: { ...filter, aksi: { in: ["DITOLAK", "APPROVAL_DIBATALKAN"] } },
      orderBy: { id: "desc" },
    }),
  ]);

  const sama = (a, b) => a.kantorId === b.kantorId && a.periodeId === b.periodeId;
  return penugasan
    .filter((p) => ditolak.some((d) => sama(d, p)))
    .map((p) => {
      const terakhir = penolakan.find((r) => sama(r, p));
      return {
        kantorId: p.kantorId,
        nama: p.kantor.nama,
        alasan: terakhir?.catatan || "-",
        oleh: terakhir?.olehNama || null,
        waktu: terakhir
          ? terakhir.dibuatPada.toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" })
          : null,
      };
    });
}

module.exports = { ringkasStatusTim, jumlahKriteriaPeriode, progresPeriode, kantorPerluRevisi };
