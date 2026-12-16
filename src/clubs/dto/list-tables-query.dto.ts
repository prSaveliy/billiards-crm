import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';
import { table_status, table_type } from '../../../generated/prisma/client';

export class ListTablesQueryDto {
  @ApiPropertyOptional({ enum: table_type })
  @IsOptional()
  @IsEnum(table_type)
  tableType?: table_type;

  @ApiPropertyOptional({ enum: table_status })
  @IsOptional()
  @IsEnum(table_status)
  tableStatus?: table_status;
}
