import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { SponsorsController } from './sponsors.controller';
import { SponsorsRepository } from './sponsors.repository';
import { SponsorsService } from './sponsors.service';

@Module({
  imports: [PrismaModule],
  controllers: [SponsorsController],
  providers: [SponsorsRepository, SponsorsService],
  exports: [SponsorsRepository],
})
export class SponsorsModule {}
