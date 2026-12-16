import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsInt, Max, Min, ValidateIf } from 'class-validator';
import { table_status, table_type } from '../../../generated/prisma/client';

export class UpdateTableDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 32767, example: 2 })
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(32767)
  tableNumber?: number;

  @ApiPropertyOptional({ enum: table_type })
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsEnum(table_type)
  tableType?: table_type;

  @ApiPropertyOptional({ enum: table_status })
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsEnum(table_status)
  tableStatus?: table_status;
}
