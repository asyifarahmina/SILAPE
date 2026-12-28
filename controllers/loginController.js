// controllers/authController.js
const bcrypt = require("bcrypt");
const { PrismaClient } = require("@prisma/client");
const { kantorPerluRevisi } = require("../services/alurPenilaian");
const prisma = new PrismaClient();

function redirectByRole(peran) {
  if (peran === "SUPERADMINTPM" || peran === "ADMIN") return "/dashboardAdmin";
  if (peran === "TIMPENILAI") return "/home";
  return "/";
}

function timLabel(timKode) {
  // TimKode enum: TIM1..TIM10 -> "TIM 1".."TIM 10"
  if (!timKode) return null;
  const m = String(timKode).match(/^TIM(\d+)$/);
  return m ? `TIM ${m[1]}` : String(timKode);
}

exports.getlogin = (req, res) => {
  if (req.session?.user?.username) {
    return res.redirect(redirectByRole(req.session.user.peran));
  }

  return res.render("login", {
    title: "Login - SILAPE",
    appName: "SILAPE",
    message: "",
    error: null,
    username: "",
  });
};

function gagalLogin(res, status, error, username) {
  return res.status(status).render("login", {
    title: "Login - SILAPE",
    appName: "SILAPE",
    message: "",
    error,
    username: username || "",
  });
}

const SALAH = "Username atau password salah (perhatikan huruf besar/kecil)";

exports.postlogin = async (req, res) => {
  const username = String(req.body?.username || "");
  const password = String(req.body?.password || "");

  try {
    if (!username || !password) {
      return gagalLogin(res, 400, "Username dan password harus diisi", username);
    }

    // Perbandingan === karena collation MySQL tidak membedakan huruf besar/kecil
    const pengguna = await prisma.pengguna.findUnique({ where: { username } });

    // 1. Akun admin / superadmin
    if (pengguna && pengguna.peran !== "TIMPENILAI") {
      if (pengguna.username !== username || !(await bcrypt.compare(password, pengguna.kataSandiHash))) {
        return gagalLogin(res, 401, SALAH, username);
      }
      if (!pengguna.statusAktif || pengguna.dihapusPada) {
        return gagalLogin(res, 403, "Akun tidak aktif. Hubungi administrator.", username);
      }

      req.session.anggotaAktif = null;
      req.session.user = {
        username: pengguna.username,
        loginUsername: pengguna.username,
        peran: pengguna.peran,
        timKode: null,
        timLabel: null,
      };
      return res.redirect(redirectByRole(pengguna.peran));
    }

    // 2. Akun pribadi anggota tim penilai.
    // Username yang sama bisa ada di periode lama, jadi utamakan periode aktif lalu yang terbaru.
    const kandidat = (
      await prisma.anggotaTim.findMany({
        where: { username, kataSandiHash: { not: null } },
        include: { akun: { include: { periode: true } } },
        orderBy: { id: "desc" },
      })
    ).filter((a) => a.username === username);
    const anggota = kandidat.find((a) => a.akun.periode?.statusAktif) || kandidat[0];

    if (!anggota) {
      // Akun tim bersama (format lama) sudah tidak bisa dipakai login
      if (
        pengguna &&
        pengguna.username === username &&
        (await bcrypt.compare(password, pengguna.kataSandiHash))
      ) {
        return gagalLogin(
          res,
          403,
          "Akun tim bersama sudah tidak digunakan. Minta administrator membuatkan akun pribadi Anda.",
          username
        );
      }
      return gagalLogin(res, 401, SALAH, username);
    }

    if (!(await bcrypt.compare(password, anggota.kataSandiHash))) {
      return gagalLogin(res, 401, SALAH, username);
    }

    const tim = anggota.akun;
    if (!anggota.statusAktif || !tim.statusAktif || tim.dihapusPada) {
      return gagalLogin(res, 403, "Akun tidak aktif. Hubungi administrator.", username);
    }
    if (!tim.timKode || !tim.periode) {
      return gagalLogin(res, 403, "Tim Anda belum terdaftar di periode penilaian. Hubungi administrator.", username);
    }
    if (!tim.periode.statusAktif) {
      return gagalLogin(
        res,
        403,
        `Akun ini terdaftar di periode "${tim.periode.namaPeriode}" yang sudah tidak aktif.`,
        username
      );
    }

    // user.username tetap merujuk ke tim (pemilik penugasan & penilaian),
    // sedangkan orang yang login ada di anggotaAktif.
    req.session.user = {
      username: tim.username,
      loginUsername: anggota.username,
      nama: anggota.nama,
      peran: "TIMPENILAI",
      timKode: tim.timKode,
      timLabel: timLabel(tim.timKode),
    };
    req.session.anggotaAktif = { id: anggota.id, urutan: anggota.urutan, nama: anggota.nama };
    return res.redirect("/home");
  } catch (err) {
    console.error("Login error:", err);
    return gagalLogin(res, 500, "Terjadi kesalahan server. Silakan coba lagi.", username);
  }
};

exports.logout = (req, res) => {
  req.session.destroy((err) => {
    if (err) console.error("Logout error:", err);
    return res.redirect("/login");
  });
};

// Fallback jika konfigurasi bobot belum ada/terbaca
const DEFAULT_EXPECTED_DETAIL_COUNT = 16;

exports.gethome = async (req, res) => {
  if (!req.session?.user?.username) return res.redirect("/login");

  let totalAssessed = 0;
  let finalAverage = 0;
  let kantorAverages = [];
  let perluRevisi = [];

  try {
    const user = req.session.user;

    perluRevisi = await kantorPerluRevisi(prisma, {
      akunUsername: user.username,
      anggotaId: req.session.anggotaAktif?.id
    });

    // Selalu gunakan periode aktif terbaru (agar saat admin mengganti periode, home ikut menyesuaikan)
    const activePeriode = await prisma.periodePenilaian.findFirst({
      where: { statusAktif: true },
      orderBy: [{ tahun: 'desc' }, { semester: 'desc' }, { diubahPada: 'desc' }]
    });

    // 1. Ambil data user lengkap untuk tahu timKode
    const pengguna = await prisma.pengguna.findUnique({
      where: { username: user.username },
      include: { anggotaTim: true }
    });

    if (pengguna && pengguna.peran === 'TIMPENILAI' && pengguna.timKode && activePeriode) {
      // 2. Ambil Penugasan Kantor untuk User ini
      const penugasan = await prisma.penugasanKantorAkun.findMany({
        where: {
          akunUsername: user.username,
          periodeId: activePeriode.id,
          statusAktif: true
        },
        include: {
          kantor: true
        }
      });

      // Expected count detail dinamis mengikuti konfigurasi periode aktif
      const configBobot = await prisma.konfigurasiBobot.findFirst({
        where: { periodeId: activePeriode.id, statusAktif: true },
        include: { _count: { select: { bobotKriteria: true } }, bobotKriteria: true }
      });
      const expectedCount = configBobot?._count?.bobotKriteria || DEFAULT_EXPECTED_DETAIL_COUNT;

      const bobotKriteria = Array.isArray(configBobot?.bobotKriteria) ? configBobot.bobotKriteria : [];

      // 3. Ambil anggota tim (orang) yang aktif untuk akun tim ini
      const anggotaTimAktif = (pengguna.anggotaTim || [])
        .filter((a) => a.statusAktif)
        .sort((a, b) => a.urutan - b.urutan);

      const anggotaIdsAktif = anggotaTimAktif.map((a) => a.id);
      const totalAnggotaTim = anggotaIdsAktif.length;

      let sumRata = 0;
      let countRata = 0;
      const kantorAveragesLocal = [];

      // 4. Loop setiap kantor yang ditugaskan
      for (const p of penugasan) {
        // Ambil semua penilaian tim untuk kantor & periode ini
        const penilaianTim = await prisma.penilaian.findMany({
          where: {
            periodeId: p.periodeId,
            kantorId: p.kantorId,
            akunUsername: user.username,
            anggotaId: { in: anggotaIdsAktif }
          },
          select: {
            anggotaId: true,
            status: true,
            tanggalMulaiInput: true,
            tanggalSubmit: true,
            dibuatPada: true,
            diubahPada: true,
            detail: {
              select: {
                nilai: true,
                kunciKriteria: true
              }
            }
          }
        });

        const hasStarted = penilaianTim.length > 0;
        if (hasStarted) {
          totalAssessed++;
        }

        // Logic Hitung Rata-rata (Mirip daftarPenilaianController)
        const isPenilaianComplete = (penilaian) => {
          if (!penilaian || penilaian.status === 'REJECTED') return false;
          // Cek jumlah detail
          if (!penilaian.detail || penilaian.detail.length < expectedCount) return false;
          return true;
        };

        const completedByAnggotaId = new Map();
        for (const anggotaId of anggotaIdsAktif) {
          const list = penilaianTim.filter((pTim) => Number(pTim.anggotaId) === Number(anggotaId));
          const completed = list.some(isPenilaianComplete);
          completedByAnggotaId.set(Number(anggotaId), completed);
        }

        const completedCount = Array.from(completedByAnggotaId.values()).filter(Boolean).length;
        const allComplete = totalAnggotaTim > 0 && completedCount >= totalAnggotaTim;

        if (allComplete) {
          // Ambil penilaian "terbaru" (atau yang paling valid) dari tiap anggota
          const completedPerAnggota = new Map();
          for (const anggotaId of anggotaIdsAktif) {
            const list = penilaianTim
              .filter((pTim) => Number(pTim.anggotaId) === Number(anggotaId))
              .filter(isPenilaianComplete)
              .sort((a, b) => {
                const da = a.diubahPada || a.tanggalSubmit || a.tanggalMulaiInput || a.dibuatPada || new Date(0);
                const db = b.diubahPada || b.tanggalSubmit || b.tanggalMulaiInput || b.dibuatPada || new Date(0);
                return db - da; // Descending
              });
            if (list.length > 0) completedPerAnggota.set(Number(anggotaId), list[0]);
          }

          const completedList = Array.from(completedPerAnggota.values());
          const allDetails = completedList.flatMap((pTim) => pTim.detail || []);

          if (bobotKriteria.length > 0 && allDetails.length > 0) {
            const valuesByKey = new Map();
            for (const d of allDetails) {
              const key = d?.kunciKriteria;
              if (!key) continue;
              const n = Number(d.nilai);
              if (!Number.isFinite(n)) continue;
              const list = valuesByKey.get(key) || [];
              list.push(n);
              valuesByKey.set(key, list);
            }

            let totalSkorAkhir = 0;
            for (const b of bobotKriteria) {
              const key = b.kunciKriteria;
              const list = valuesByKey.get(key) || [];
              if (list.length === 0) continue;
              const sum = list.reduce((acc, v) => acc + v, 0);
              const avg = sum / list.length;
              const weight = Number.parseFloat(String(b.bobot));
              if (!Number.isFinite(weight)) continue;
              totalSkorAkhir += avg * weight;
            }

            const nilaiAkhir = Number(totalSkorAkhir.toFixed(2));
            kantorAveragesLocal.push({ kantor: p.kantor?.nama || `Kantor ${p.kantorId}`, nilai: nilaiAkhir });
            sumRata += totalSkorAkhir;
            countRata++;
          }
        }
      }

      // Hitung final average
      if (countRata > 0) {
        finalAverage = (sumRata / countRata).valueOf(); // Biarkan number dulu
      }

      kantorAverages = kantorAveragesLocal.sort((a, b) => String(a.kantor).localeCompare(String(b.kantor)));
    }

  } catch (err) {
    console.error("Error calculating home stats:", err);
  }

  // Format ke string fixed 1 desimal jika perlu, atau kirim sebagai number
  // Di view nanti ditampilkan. Kalau 0 tetap 0.
  const formattedAverage = finalAverage % 1 === 0 ? finalAverage : finalAverage.toFixed(2);

  return res.render("home", {
    title: "Home",
    user: req.session.user,
    totalAssessed,
    finalAverage: formattedAverage,
    kantorAverages,
    perluRevisi
  });
};

exports.requireAuth = (req, res, next) => {
  if (!req.session?.user?.username) return res.redirect("/login");
  next();
};

exports.requireRole = (...allowedRoles) => {
  return (req, res, next) => {
    const role = req.session?.user?.peran;
    if (!role) return res.redirect("/login");
    if (!allowedRoles.includes(role)) return res.status(403).send("Forbidden");
    next();
  };
};
