import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { user_role } from '../../generated/prisma/client';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ListPlayersQueryDto } from './dto/list-players-query.dto';
import {
  PaginatedPlayersResponseDto,
  PlayerDetailResponseDto,
} from './dto/player-response.dto';
import { UpdatePlayerDto } from './dto/update-player.dto';
import { PlayersService } from './players.service';

@ApiTags('Players')
@Controller('players')
export class PlayersController {
  constructor(private readonly playersService: PlayersService) {}

  @Public()
  @Get()
  @ApiOperation({
    summary: 'List active players with filtering, sorting, and pagination',
  })
  @ApiResponse({ status: 200, type: PaginatedPlayersResponseDto })
  listPlayers(
    @Query() query: ListPlayersQueryDto,
  ): Promise<PaginatedPlayersResponseDto> {
    return this.playersService.listPlayers(query);
  }

  @Public()
  @Get(':id')
  @ApiOperation({ summary: 'Get active player profile and team memberships' })
  @ApiResponse({ status: 200, type: PlayerDetailResponseDto })
  getPlayerById(
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<PlayerDetailResponseDto> {
    return this.playersService.getPlayerById(id);
  }

  @Roles(user_role.DIRECTOR, user_role.ADMIN)
  @Patch(':id')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Update player rating or sports title (DIRECTOR/ADMIN)',
  })
  @ApiResponse({ status: 200, type: PlayerDetailResponseDto })
  updatePlayer(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdatePlayerDto,
  ): Promise<PlayerDetailResponseDto> {
    return this.playersService.updatePlayer(id, dto);
  }
}
