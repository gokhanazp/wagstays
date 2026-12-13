-- AlterTable
ALTER TABLE "Booking" ADD COLUMN     "acceptedAt" TIMESTAMP(3),
ADD COLUMN     "paidAt" TIMESTAMP(3),
ADD COLUMN     "paymentDueAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "PlatformSettings" ADD COLUMN     "enabledPetKinds" TEXT[] DEFAULT ARRAY['DOG']::TEXT[],
ADD COLUMN     "serviceFeeBps" INTEGER NOT NULL DEFAULT 1000;

-- CreateTable
CREATE TABLE "SitterDayOverride" (
    "id" TEXT NOT NULL,
    "sitterId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "open" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SitterDayOverride_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SitterDayOverride_sitterId_date_key" ON "SitterDayOverride"("sitterId", "date");

-- AddForeignKey
ALTER TABLE "SitterDayOverride" ADD CONSTRAINT "SitterDayOverride_sitterId_fkey" FOREIGN KEY ("sitterId") REFERENCES "SitterProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;


ALTER TABLE "SitterDayOverride" ENABLE ROW LEVEL SECURITY;
