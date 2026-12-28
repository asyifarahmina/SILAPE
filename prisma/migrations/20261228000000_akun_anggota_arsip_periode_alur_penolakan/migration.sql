-- DropForeignKey
ALTER TABLE `pengguna` DROP FOREIGN KEY `pengguna_periodeId_fkey`;

-- DropForeignKey
ALTER TABLE `penugasan_kantor_akun` DROP FOREIGN KEY `penugasan_kantor_akun_periodeId_fkey`;

-- DropForeignKey
ALTER TABLE `penugasan_kantor_akun` DROP FOREIGN KEY `penugasan_kantor_akun_kantorId_fkey`;

-- DropForeignKey
ALTER TABLE `penugasan_kantor_akun` DROP FOREIGN KEY `penugasan_kantor_akun_akunUsername_fkey`;

-- DropForeignKey
ALTER TABLE `konfigurasi_bobot` DROP FOREIGN KEY `konfigurasi_bobot_periodeId_fkey`;

-- DropForeignKey
ALTER TABLE `penilaian` DROP FOREIGN KEY `penilaian_periodeId_fkey`;

-- DropForeignKey
ALTER TABLE `penilaian` DROP FOREIGN KEY `penilaian_kantorId_fkey`;

-- DropForeignKey
ALTER TABLE `penilaian` DROP FOREIGN KEY `penilaian_akunUsername_fkey`;

-- AlterTable
ALTER TABLE `anggota_tim` ADD COLUMN `kataSandiHash` VARCHAR(191) NULL,
    ADD COLUMN `periodeId` INTEGER NULL,
    ADD COLUMN `username` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `periode_penilaian` ADD COLUMN `diarsipkanOlehUsername` VARCHAR(191) NULL,
    ADD COLUMN `diarsipkanPada` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `penilaian` MODIFY `status` ENUM('DRAFT', 'SUBMIT', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'DRAFT';

-- CreateTable
CREATE TABLE `riwayat_approval` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `periodeId` INTEGER NOT NULL,
    `kantorId` INTEGER NOT NULL,
    `akunUsername` VARCHAR(191) NOT NULL,
    `aksi` ENUM('DIAJUKAN', 'DIAJUKAN_ULANG', 'DISETUJUI', 'DITOLAK', 'APPROVAL_DIBATALKAN') NOT NULL,
    `catatan` TEXT NULL,
    `olehNama` VARCHAR(191) NOT NULL,
    `dibuatPada` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `riwayat_approval_periodeId_kantorId_idx`(`periodeId`, `kantorId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `anggota_tim_username_idx` ON `anggota_tim`(`username`);

-- CreateIndex
CREATE UNIQUE INDEX `anggota_tim_periodeId_username_key` ON `anggota_tim`(`periodeId`, `username`);

-- AddForeignKey
ALTER TABLE `pengguna` ADD CONSTRAINT `pengguna_periodeId_fkey` FOREIGN KEY (`periodeId`) REFERENCES `periode_penilaian`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `penugasan_kantor_akun` ADD CONSTRAINT `penugasan_kantor_akun_periodeId_fkey` FOREIGN KEY (`periodeId`) REFERENCES `periode_penilaian`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `penugasan_kantor_akun` ADD CONSTRAINT `penugasan_kantor_akun_kantorId_fkey` FOREIGN KEY (`kantorId`) REFERENCES `kantor`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `penugasan_kantor_akun` ADD CONSTRAINT `penugasan_kantor_akun_akunUsername_fkey` FOREIGN KEY (`akunUsername`) REFERENCES `pengguna`(`username`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `konfigurasi_bobot` ADD CONSTRAINT `konfigurasi_bobot_periodeId_fkey` FOREIGN KEY (`periodeId`) REFERENCES `periode_penilaian`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `penilaian` ADD CONSTRAINT `penilaian_periodeId_fkey` FOREIGN KEY (`periodeId`) REFERENCES `periode_penilaian`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `penilaian` ADD CONSTRAINT `penilaian_kantorId_fkey` FOREIGN KEY (`kantorId`) REFERENCES `kantor`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `penilaian` ADD CONSTRAINT `penilaian_akunUsername_fkey` FOREIGN KEY (`akunUsername`) REFERENCES `pengguna`(`username`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `riwayat_approval` ADD CONSTRAINT `riwayat_approval_periodeId_fkey` FOREIGN KEY (`periodeId`) REFERENCES `periode_penilaian`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `riwayat_approval` ADD CONSTRAINT `riwayat_approval_kantorId_fkey` FOREIGN KEY (`kantorId`) REFERENCES `kantor`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `riwayat_approval` ADD CONSTRAINT `riwayat_approval_akunUsername_fkey` FOREIGN KEY (`akunUsername`) REFERENCES `pengguna`(`username`) ON DELETE RESTRICT ON UPDATE CASCADE;


-- Backfill: samakan periode anggota dengan periode timnya
UPDATE `anggota_tim` a JOIN `pengguna` p ON p.`username` = a.`akunUsername` SET a.`periodeId` = p.`periodeId`;
