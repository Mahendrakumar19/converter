import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateTranslationDto {
  @ApiProperty({ example: 'hi', description: 'Target ISO language code (e.g., hi, es, fr)' })
  @IsString()
  @MaxLength(16)
  @Matches(/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,4})?$/, {
    message: 'targetLanguage must be a valid language code such as hi, es, or zh-CN.',
  })
  targetLanguage!: string;

  @ApiPropertyOptional({
    example: false,
    description: 'Create a new translation version even if one already exists',
  })
  @IsOptional()
  @IsBoolean()
  forceNewVersion?: boolean;
}

export class ListTranslationSegmentsQueryDto {
  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  page?: string;

  @ApiPropertyOptional({ example: 50 })
  @IsOptional()
  limit?: string;

  @ApiPropertyOptional({ example: 'अनुवाद' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;

  @ApiPropertyOptional({ enum: ['PENDING', 'COMPLETED', 'FAILED', 'FLAGGED'] })
  @IsOptional()
  @IsIn(['PENDING', 'COMPLETED', 'FAILED', 'FLAGGED'])
  status?: 'PENDING' | 'COMPLETED' | 'FAILED' | 'FLAGGED';
}

export class EditTranslationSegmentDto {
  @ApiProperty({ example: 'हमारे एंटरप्राइज़ वीडियो लोकलाइज़ेशन प्लेटफ़ॉर्म में आपका स्वागत है।' })
  @IsString()
  @MinLength(1)
  @MaxLength(10000)
  translatedText!: string;

  @ApiPropertyOptional({ example: 'Removed stray non-Devanagari character after manual review.' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  comment?: string;
}

export class ReviewTranslationSegmentDto {
  @ApiProperty({
    enum: ['PENDING_REVIEW', 'IN_REVIEW', 'APPROVED', 'REJECTED', 'NEEDS_REVISION'],
  })
  @IsIn(['PENDING_REVIEW', 'IN_REVIEW', 'APPROVED', 'REJECTED', 'NEEDS_REVISION'])
  reviewStatus!:
    | 'PENDING_REVIEW'
    | 'IN_REVIEW'
    | 'APPROVED'
    | 'REJECTED'
    | 'NEEDS_REVISION';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  flaggedReason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  comment?: string;
}

export class ReviewTranslationDto {
  @ApiProperty({
    enum: ['IN_REVIEW', 'APPROVED', 'REJECTED', 'NEEDS_REVISION'],
  })
  @IsIn(['IN_REVIEW', 'APPROVED', 'REJECTED', 'NEEDS_REVISION'])
  reviewStatus!: 'IN_REVIEW' | 'APPROVED' | 'REJECTED' | 'NEEDS_REVISION';

  @ApiPropertyOptional({ example: 'All segments reviewed and Hindi terminology verified.' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  reviewNotes?: string;
}

export class CreateTranslationCommentDto {
  @ApiProperty({ example: 'Check glossary alignment for PostgreSQL in segment 3.' })
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  body!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  translationSegmentId?: string;
}
