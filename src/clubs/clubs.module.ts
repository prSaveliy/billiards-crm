import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { ClubsController } from './clubs.controller';
import { ClubsRepository } from './clubs.repository';
import { ClubsService } from './clubs.service';

@Module({
  imports: [PrismaModule],
  controllers: [ClubsController],
  providers: [ClubsRepository, ClubsService],
  exports: [ClubsRepository],
})
export class ClubsModule {}
