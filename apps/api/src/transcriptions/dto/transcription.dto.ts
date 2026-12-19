import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export class StartTranscriptionDto {
  @ApiPropertyOptional({
    example: 'en',
    description: 'Source language, "hinglish" for mixed Hindi and English, or "auto"',
  })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  @Matches(/^(auto|hinglish|[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,4})?)$/, {
    message: 'Language must be "auto", "hinglish", or an ISO-639 code (e.g., en, hi, es).',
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
