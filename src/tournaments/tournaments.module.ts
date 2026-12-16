import { Module } from '@nestjs/common';
import { ClubsModule } from '../clubs/clubs.module';
import { MailerModule } from '../mailer/mailer.module';
import { PlayersModule } from '../players/players.module';
import { PrismaModule } from '../prisma/prisma.module';
import { TeamsModule } from '../teams/teams.module';
import { TournamentsController } from './tournaments.controller';
import { TournamentsRepository } from './tournaments.repository';
import { TournamentsService } from './tournaments.service';

@Module({
  imports: [
    PrismaModule,
    MailerModule,
    ClubsModule,
    PlayersModule,
    TeamsModule,
  ],
  controllers: [TournamentsController],
  providers: [TournamentsRepository, TournamentsService],
  exports: [TournamentsRepository],
})
export class TournamentsModule {}
