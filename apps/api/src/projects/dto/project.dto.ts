import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class CreateProjectDto {
  @ApiProperty({ example: 'Q4 Product Launch Localization' })
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  name!: string;

  @ApiPropertyOptional({ example: 'Multilingual dubbing for product keynote' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @ApiPropertyOptional({ example: 'en', default: 'en' })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  defaultSourceLanguage?: string;
}

export class AddProjectMemberDto {
  @ApiProperty()
  @IsUUID()
  userId!: string;

  @ApiProperty({ enum: ['PROJECT_MANAGER', 'EDITOR', 'REVIEWER', 'VIEWER'] })
  @IsIn(['PROJECT_MANAGER', 'EDITOR', 'REVIEWER', 'VIEWER'])
  role!: 'PROJECT_MANAGER' | 'EDITOR' | 'REVIEWER' | 'VIEWER';
}
