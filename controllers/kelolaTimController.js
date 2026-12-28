const bcrypt = require("bcrypt");
const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient();

// List Tim Static (sesuai denga Enum TimKode di schema)
const TIM_LIST = [
  { id: "TIM1", nama: "TIM 1" },
  { id: "TIM2", nama: "TIM 2" },
  { id: "TIM3", nama: "TIM 3" },
  { id: "TIM4", nama: "TIM 4" },
  { id: "TIM5", nama: "TIM 5" },
  { id: "TIM6", nama: "TIM 6" },
  { id: "TIM7", nama: "TIM 7" },
  { id: "TIM8", nama: "TIM 8" },
  { id: "TIM9", nama: "TIM 9" },
  { id: "TIM10", nama: "TIM 10" },
];

// Helper redirect
const HALAMAN_KELOLA = "/kelola-tim-penilai";
function go(res, type, msg) {
  return res.redirect(`${HALAMAN_KELOLA}?${type}=${encodeURIComponent(msg)}`);
}

exports.index = async (req, res) => {
  try {
    // Ambil filter role dari query, default 'TIM_PENILAI' (tapi mapper ke DB value)
    const roleFilter = req.query.role || "TIM_PENILAI";

    // Mapping UI Value -> DB Value
    let dbRole = "TIMPENILAI"; // Default
    if (roleFilter === "ADMIN") dbRole = "ADMIN";
    // Jika ada role lain, tambahkan di sini

    // 0. Ambil Periode Aktif
    const activePeriode = await prisma.periodePenilaian.findFirst({
      where: { statusAktif: true },
    });

    const whereClause = {
      dihapusPada: null,
      peran: dbRole,
    };

    // Jika filter TIM_PENILAI, hanya ambil yang periodeId-nya AKTIF
    if (dbRole === "TIMPENILAI") {
      if (activePeriode) {
        // Tim lama tanpa periode ikut tampil supaya bisa dilengkapi akunnya
        whereClause.OR = [{ periodeId: activePeriode.id }, { periodeId: null }];
      } else {
        whereClause.periodeId = null;
      }
    }

    const users = await prisma.pengguna.findMany({
      where: whereClause,
      include: {
        anggotaTim: {
          where: { statusAktif: true },
          orderBy: { urutan: "asc" },
        },
        periode: true,
      },
      // Sort by CreatedAt DESC (since only 1 period shown)
      orderBy: { dibuatPada: "desc" },
    });

    // Mapping data untuk view
    const mapped = users.map((u) => {
      // Cari nama tim berdasarkan enum
      const timDef = TIM_LIST.find((t) => t.id === u.timKode);

      // Ambil nama anggota pertama sebagai 'Ketua' (display nama utama)
      let displayName = "Tanpa Nama";

      if (u.peran === "TIMPENILAI") {
        const ketua = u.anggotaTim.find(a => a.urutan === 1);
        if (ketua) displayName = ketua.nama;
      } else {
        // Untuk Admin, pakai field nama dari table Pengguna (jika ada) atau username
        displayName = u.nama || u.username;
      }

      return {
        username: u.username,
        nama: displayName,
        timKode: u.timKode,
        timNama: timDef ? timDef.nama : "-",
        statusAktif: u.statusAktif,
        peran: u.peran,
        // Hash password tidak boleh ikut terkirim ke halaman
        anggota: u.anggotaTim.map(({ urutan, nama, username }) => ({ urutan, nama, username })),
        periode: u.periode // info periode
      };
    });

    return res.render("admin/kelola-tim-penilai", {
      users: mapped,
      timList: TIM_LIST,
      title: "Kelola Tim Penilai",
      currentRole: roleFilter,
      activePeriode: activePeriode, // Kirim info periode aktif ke view
      error: req.query.error || null,
      success: req.query.success || null,
    });
  } catch (err) {
    console.error(err);
    return res.status(500).send("Gagal memuat data kelola tim.");
  }
};

const MAKS_ANGGOTA = 5;

// Error yang pesannya aman ditampilkan ke admin
class InputError extends Error {}

function cekUsername(username, label) {
  if (username.length < 4) throw new InputError(`${label}: username minimal 4 karakter`);
  if (/\s/.test(username)) throw new InputError(`${label}: username tidak boleh mengandung spasi`);
}

function cekPassword(password, label) {
  if (password.length < 6) throw new InputError(`${label}: password minimal 6 karakter`);
}

// Baca anggota1..5 beserta username & password masing-masing dari form
function bacaAnggota(body) {
  const list = [];
  for (let urutan = 1; urutan <= MAKS_ANGGOTA; urutan++) {
    const nama = String(body[`anggota${urutan}`] || "").trim();
    const username = String(body[`username${urutan}`] || "").trim();
    const password = String(body[`password${urutan}`] || "");
    const label = `Anggota ${urutan}`;

    if (!nama) {
      if (username || password) throw new InputError(`${label}: nama wajib diisi`);
      continue;
    }
    if (!username) throw new InputError(`${label}: username wajib diisi, setiap anggota harus punya akun sendiri`);
    cekUsername(username, label);
    if (password) cekPassword(password, label);
    list.push({ urutan, nama, username, password, label });
  }

  if (!list.some((a) => a.urutan === 1)) throw new InputError("Nama Ketua (Anggota 1) wajib diisi");
  const unik = new Set(list.map((a) => a.username.toLowerCase()));
  if (unik.size !== list.length) throw new InputError("Username antar anggota tidak boleh sama");
  return list;
}

// Username anggota harus unik terhadap akun admin dan anggota tim lain di periode yang sama
async function pastikanUsernameTersedia(db, anggota, periodeId, timUsername) {
  const usernames = anggota.map((a) => a.username);
  const admin = await db.pengguna.findFirst({ where: { username: { in: usernames } } });
  if (admin) throw new InputError(`Username "${admin.username}" sudah digunakan`);

  const lain = await db.anggotaTim.findFirst({
    where: {
      username: { in: usernames },
      periodeId,
      ...(timUsername ? { akunUsername: { not: timUsername } } : {}),
    },
  });
  if (lain) throw new InputError(`Username "${lain.username}" sudah digunakan anggota tim lain di periode ini`);
}

function tanganiError(res, err, pesanUmum) {
  if (err instanceof InputError) return go(res, "error", err.message);
  if (err.code === "P2002") return go(res, "error", "Tim atau username tersebut sudah digunakan di periode ini.");
  console.error(err);
  return go(res, "error", pesanUmum);
}

exports.tambahPengguna = async (req, res) => {
  try {
    const { peran, timId } = req.body;

    if (peran === "ADMIN") {
      const username = String(req.body.username || "").trim();
      const password = String(req.body.password || "");
      cekUsername(username, "Admin");
      cekPassword(password, "Admin");

      const dipakai =
        (await prisma.pengguna.findUnique({ where: { username } })) ||
        (await prisma.anggotaTim.findFirst({ where: { username } }));
      if (dipakai) throw new InputError("Username sudah digunakan");

      await prisma.pengguna.create({
        data: { username, kataSandiHash: await bcrypt.hash(password, 10), peran: "ADMIN", statusAktif: true },
      });
      return go(res, "success", "Pengguna berhasil ditambahkan");
    }

    if (peran !== "TIM_PENILAI") throw new InputError("Role tidak valid");
    if (!TIM_LIST.some((t) => t.id === timId)) throw new InputError("Pilih Tim untuk Tim Penilai");

    const activePeriode = await prisma.periodePenilaian.findFirst({ where: { statusAktif: true } });
    if (!activePeriode) {
      throw new InputError("Tidak ada Periode Penilaian yang aktif. Aktifkan periode dulu.");
    }

    const anggota = bacaAnggota(req.body);
    const tanpaPassword = anggota.find((a) => !a.password);
    if (tanpaPassword) throw new InputError(`${tanpaPassword.label}: password wajib diisi`);

    const existingTim = await prisma.pengguna.findFirst({
      where: { timKode: timId, periodeId: activePeriode.id },
    });
    if (existingTim) throw new InputError(`Tim ${timId} sudah digunakan di periode aktif ini.`);

    await pastikanUsernameTersedia(prisma, anggota, activePeriode.id);

    const dataAnggota = await Promise.all(
      anggota.map(async (a) => ({
        urutan: a.urutan,
        nama: a.nama,
        username: a.username,
        kataSandiHash: await bcrypt.hash(a.password, 10),
        periodeId: activePeriode.id,
      }))
    );

    await prisma.pengguna.create({
      data: {
        // Pengenal internal tim; tidak dipakai untuk login
        username: `${timId}@periode-${activePeriode.id}`,
        kataSandiHash: "-",
        peran: "TIMPENILAI",
        timKode: timId,
        periodeId: activePeriode.id,
        anggotaTim: { create: dataAnggota },
      },
    });

    return go(res, "success", "Tim berhasil ditambahkan. Setiap anggota login dengan akunnya masing-masing.");
  } catch (err) {
    return tanganiError(res, err, "Gagal menambahkan pengguna silakan cek log");
  }
};

exports.editPengguna = async (req, res) => {
  try {
    const { username, password, timId } = req.body;
    if (!username) throw new InputError("Username tidak valid");

    const pengguna = await prisma.pengguna.findUnique({
      where: { username },
      include: { periode: true, anggotaTim: true },
    });
    if (!pengguna || pengguna.dihapusPada) throw new InputError("Pengguna tidak ditemukan");

    if (pengguna.peran !== "TIMPENILAI") {
      if (password && password.trim() !== "") {
        cekPassword(password, "Akun");
        await prisma.pengguna.update({
          where: { username },
          data: { kataSandiHash: await bcrypt.hash(password, 10) },
        });
      }
      return go(res, "success", "Pengguna berhasil diubah");
    }

    if (pengguna.periode?.diarsipkanPada) {
      throw new InputError("Tim ini berada di periode arsip dan tidak dapat diubah");
    }

    // Tim lama yang belum terikat periode dimasukkan ke periode aktif
    let periodeId = pengguna.periodeId;
    if (!periodeId) {
      const activePeriode = await prisma.periodePenilaian.findFirst({ where: { statusAktif: true } });
      if (!activePeriode) throw new InputError("Aktifkan periode dulu sebelum mengubah tim ini.");
      periodeId = activePeriode.id;
    }

    const timKode = timId || pengguna.timKode;
    if (!TIM_LIST.some((t) => t.id === timKode)) throw new InputError("Tim tidak valid");
    const bentrok = await prisma.pengguna.findFirst({
      where: { timKode, periodeId, username: { not: username } },
    });
    if (bentrok) throw new InputError(`Tim ${timKode} sudah digunakan di periode ini.`);

    const anggota = bacaAnggota(req.body);
    const byUrutan = new Map(pengguna.anggotaTim.map((a) => [a.urutan, a]));
    for (const a of anggota) {
      if (!a.password && !byUrutan.get(a.urutan)?.kataSandiHash) {
        throw new InputError(`${a.label}: password wajib diisi karena belum punya akun`);
      }
    }
    await pastikanUsernameTersedia(prisma, anggota, periodeId, username);

    const hashes = new Map();
    await Promise.all(
      anggota.filter((a) => a.password).map(async (a) => {
        hashes.set(a.urutan, await bcrypt.hash(a.password, 10));
      })
    );

    await prisma.$transaction(async (tx) => {
      await tx.pengguna.update({ where: { username }, data: { timKode, periodeId } });

      // Kosongkan dulu supaya username bisa ditukar antar anggota tanpa bentrok
      await tx.anggotaTim.updateMany({ where: { akunUsername: username }, data: { username: null, periodeId } });

      for (const a of anggota) {
        const data = { nama: a.nama, username: a.username, periodeId, statusAktif: true };
        if (hashes.has(a.urutan)) data.kataSandiHash = hashes.get(a.urutan);
        await tx.anggotaTim.upsert({
          where: { akunUsername_urutan: { akunUsername: username, urutan: a.urutan } },
          update: data,
          create: { ...data, akunUsername: username, urutan: a.urutan },
        });
      }

      // Anggota yang dikosongkan: hapus jika belum pernah menilai, selain itu nonaktifkan
      const dipertahankan = new Set(anggota.map((a) => a.urutan));
      for (const lama of pengguna.anggotaTim) {
        if (dipertahankan.has(lama.urutan)) continue;
        const punyaPenilaian = await tx.penilaian.findFirst({ where: { anggotaId: lama.id } });
        if (punyaPenilaian) {
          await tx.anggotaTim.update({
            where: { id: lama.id },
            data: { statusAktif: false, kataSandiHash: null },
          });
        } else {
          await tx.anggotaTim.delete({ where: { id: lama.id } });
        }
      }
    });

    return go(res, "success", "Pengguna berhasil diubah");
  } catch (err) {
    return tanganiError(res, err, "Gagal mengubah pengguna");
  }
};

exports.hapusPengguna = async (req, res) => {
  try {
    const { username } = req.body;
    const pembuat = req.session.user;

    if (!username) return go(res, "error", "Username tidak valid");
    if (username === pembuat.username) return go(res, "error", "Tidak bisa menghapus akun sendiri");

    const pengguna = await prisma.pengguna.findUnique({ where: { username }, include: { periode: true } });
    if (!pengguna) return go(res, "error", "Pengguna tidak ditemukan");
    if (pengguna.periode?.diarsipkanPada) {
      return go(res, "error", "Tim di periode arsip tidak dapat dihapus");
    }

    // CEK DEPENDENCY untuk User/Tim
    const hasPenilaian = await prisma.penilaian.findFirst({ where: { akunUsername: username } });
    const hasPenugasan = await prisma.penugasanKantorAkun.findFirst({ where: { akunUsername: username } });

    if (hasPenilaian || hasPenugasan) {
      // Jangan hapus, tampilkan alert error
      return go(res, "error", "Pengguna tidak bisa dihapus karena sudah memiliki aktivitas penilaian");
    } else {
      // Hard delete
      // Note: Cascade delete on schema handles relations, but be careful.
      // Schema says: AnggotaTim onDelete Cascade.
      await prisma.pengguna.delete({
        where: { username }
      });
    }

    return go(res, "success", "Pengguna berhasil dihapus");
  } catch (err) {
    console.error(err);
    return go(res, "error", "Gagal menghapus pengguna");
  }
};
