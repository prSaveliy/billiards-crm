import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { PlayersController } from './players.controller';
import { PlayersRepository } from './players.repository';
import { PlayersService } from './players.service';

@Module({
  imports: [PrismaModule],
  controllers: [PlayersController],
  providers: [PlayersRepository, PlayersService],
  exports: [PlayersRepository],
})
export class PlayersModule {}
