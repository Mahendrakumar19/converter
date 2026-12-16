import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';

export class InitiateUploadDto {
  @ApiProperty({ example: '7b5c9f10-3a2d-4e9b-9f1a-1234567890ab' })
  @IsUUID()
  projectId!: string;

  @ApiProperty({ example: 'sample-video.mp4' })
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  filename!: string;

  @ApiProperty({ example: 'video/mp4' })
  @IsString()
  @MinLength(3)
  @MaxLength(120)
  contentType!: string;

  @ApiProperty({ example: 10485760 })
  @IsInt()
  @IsPositive()
  fileSizeBytes!: number;
}

export class CompleteUploadDto {
  @ApiProperty({ example: '8c6d0a21-4b3e-4f0c-af2b-2345678901bc' })
  @IsUUID()
  mediaAssetId!: string;
}

export class ListVideosQueryDto {
  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  page?: string;

  @ApiPropertyOptional({ example: 20 })
  @IsOptional()
  limit?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  projectId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder?: 'asc' | 'desc';
}
