import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export class StartTranscriptionDto {
  @ApiPropertyOptional({
    example: 'en',
    description: 'Optional ISO-639 source language override; omit or "auto" for automatic detection',
  })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  @Matches(/^(auto|[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,4})?)$/, {
    message: 'Language must be "auto" or a valid ISO-639 code (e.g., en, hi, es).',
  })
  language?: string;
}

export class ListTranscriptSegmentsQueryDto {
  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  page?: string;

  @ApiPropertyOptional({ example: 50 })
  @IsOptional()
  limit?: string;

  @ApiPropertyOptional({ example: 'localization' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;
}
