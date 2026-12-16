import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
} from 'class-validator';

export const SSO_PROVIDERS = [
  'NONE',
  'OIDC',
  'SAML',
  'GOOGLE_WORKSPACE',
  'MICROSOFT_ENTRA',
] as const;

export class UpdateSsoConfigDto {
  @ApiProperty({ enum: SSO_PROVIDERS })
  @IsIn(SSO_PROVIDERS)
  provider!: (typeof SSO_PROVIDERS)[number];

  @ApiProperty({ default: false })
  @IsBoolean()
  enabled!: boolean;

  @ApiPropertyOptional({ example: 'acme-media.com' })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  domain?: string;

  @ApiPropertyOptional({ example: 'https://login.microsoftonline.com/tenant-id/v2.0' })
  @IsOptional()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(300)
  issuer?: string;

  @ApiPropertyOptional({ example: 'api://video-localization-saas' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  audience?: string;

  @ApiPropertyOptional({ example: 'oidc-client-id-123' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  clientId?: string;

  @ApiPropertyOptional({ example: 'https://idp.acme-media.com/saml/metadata.xml' })
  @IsOptional()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(300)
  metadataUrl?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  scimEnabled?: boolean;
}
