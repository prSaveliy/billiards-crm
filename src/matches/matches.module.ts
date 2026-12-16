import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { TournamentsModule } from '../tournaments/tournaments.module';
import { MatchesController } from './matches.controller';
import { MatchesRepository } from './matches.repository';
import { MatchesService } from './matches.service';

@Module({
  imports: [PrismaModule, TournamentsModule],
  controllers: [MatchesController],
  providers: [MatchesRepository, MatchesService],
  exports: [MatchesRepository],
})
export class MatchesModule {}
