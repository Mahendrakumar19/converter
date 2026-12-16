import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateGlossaryEntryDto {
  @ApiProperty({ example: 'Cloud Computing' })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  sourceTerm!: string;

  @ApiProperty({ example: 'क्लाउड कंप्यूटिंग' })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  preferredTerm!: string;

  @ApiProperty({ example: 'en' })
  @IsString()
  @MaxLength(16)
  @Matches(/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,4})?$/)
  sourceLanguage!: string;

  @ApiProperty({ example: 'hi' })
  @IsString()
  @MaxLength(16)
  @Matches(/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,4})?$/)
  targetLanguage!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  projectId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  context?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  category?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  doNotTranslate?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  caseSensitive?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateGlossaryEntryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  sourceTerm?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  preferredTerm?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  context?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  category?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  doNotTranslate?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  caseSensitive?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class ImportGlossaryCsvDto {
  @ApiProperty({
    description:
      'CSV text with columns: sourceTerm,preferredTerm,sourceLanguage,targetLanguage,doNotTranslate,caseSensitive,category,context,description',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(500000)
  csvContent!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  projectId?: string;
}
