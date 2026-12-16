import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';
import { table_status, table_type } from '../../../generated/prisma/client';

export class CreateTableDto {
  @ApiProperty({ minimum: 1, maximum: 32767, example: 1 })
  @IsInt()
  @Min(1)
  @Max(32767)
  tableNumber!: number;

  @ApiProperty({ enum: table_type, example: table_type.PYRAMID_12FT })
  @IsEnum(table_type)
  tableType!: table_type;

  @ApiPropertyOptional({
    enum: table_status,
    default: table_status.AVAILABLE,
  })
  @IsOptional()
  @IsEnum(table_status)
  tableStatus?: table_status;
}
