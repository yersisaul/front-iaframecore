import {
  MetaIndexName,
  MetaRecord,
  MetaPersona,
  MetaVehiculo,
  MetaRostro,
  MetaOtro,
  MetaColor,
  MetaPostura
} from '../../core/domain/entities/metadata.models';
import { parseUtcDate } from '../../core/utils/date-utils';
import { toEpochMs } from '../../core/utils/nx-timestamp.utils';
import {
  OsHit,
  OsPersonaDto,
  OsVehiculoDto,
  OsRostroDto,
  OsOtroDto,
  OsColorDto,
  OsPosturaDto
} from '../repositories/dtos/opensearch-response.dto';

export class MetadataMapper {
  static sanitizeImageUrl(url?: string): string {
    if (!url) return '';
    return url.trim();
  }

  static toDomainColor(dto: any): MetaColor {
    const rawText = typeof dto?.color_text === 'string'
      ? dto.color_text
      : (typeof dto?.colorText === 'string' ? dto.colorText : '');
    return {
      colorText: rawText.trim(),
      r: typeof dto?.r === 'number' ? dto.r : 0,
      g: typeof dto?.g === 'number' ? dto.g : 0,
      b: typeof dto?.b === 'number' ? dto.b : 0,
      porcentaje: typeof dto?.porcentaje === 'number' ? dto.porcentaje : 0
    };
  }

  static toDomainColors(raw: any): MetaColor[] {
    if (!Array.isArray(raw)) return [];
    return raw
      .filter(item => item !== null && item !== undefined && typeof item === 'object')
      .map(item => MetadataMapper.toDomainColor(item))
      .filter(color => color.colorText.length > 0);
  }

  static toDomainPostura(dto: OsPosturaDto): MetaPostura {
    return {
      postura: dto.postura || '',
      conteo: typeof dto.conteo === 'number' ? dto.conteo : 0
    };
  }

  static toDomainPersona(hit: OsHit<OsPersonaDto>): MetaPersona {
    const src = hit._source;
    const score = (hit._score !== undefined && hit._score !== null && hit._score !== 1.0)
      ? hit._score
      : (typeof src.confiabilidad === 'number' ? src.confiabilidad : 0);
    const imgMinioObjectName = src.img_minio_object_name || '';
    return {
      id: hit._id,
      camara: src.camara || '',
      camara_id: src.camara_id,
      camaraIdNx: src.camara_id_nx?.trim() || undefined,
      timestamp: parseUtcDate(src.timestamp),
      timestampReal: toEpochMs(src.timestamp_real),
      confiabilidad: score,
      imgMinioObjectName,
      urlImg: imgMinioObjectName,
      tipoObjeto: src.tipo_objeto || '',
      edad: src.edad || '',
      genero: src.genero || '',
      colores: MetadataMapper.toDomainColors(src.colores),
      posturas: Array.isArray(src.posturas) ? src.posturas.map(MetadataMapper.toDomainPostura) : [],
      embedding: src.embedding
    };
  }

  static toDomainVehiculo(hit: OsHit<OsVehiculoDto>): MetaVehiculo {
    const src = hit._source;
    const score = (hit._score !== undefined && hit._score !== null && hit._score !== 1.0)
      ? hit._score
      : (typeof src.confiabilidad === 'number' ? src.confiabilidad : 0);
    const imgMinioObjectName = src.img_minio_object_name || '';
    const imgPlateCropMinioObjectName = src.img_plate_crop_minio_object_name || '';
    return {
      id: hit._id,
      camara: src.camara || '',
      camara_id: src.camara_id,
      camaraIdNx: src.camara_id_nx?.trim() || undefined,
      timestamp: parseUtcDate(src.timestamp),
      timestampReal: toEpochMs(src.timestamp_real),
      confiabilidad: score,
      imgMinioObjectName,
      imgPlateCropMinioObjectName,
      urlImg: imgMinioObjectName,
      tipoObjeto: src.tipo_objeto || '',
      colores: MetadataMapper.toDomainColors(src.colores),
      reconocimiento: src.reconocimiento || '',
      embedding: src.embedding
    };
  }

  static toDomainRostro(hit: OsHit<OsRostroDto>): MetaRostro {
    const src = hit._source;
    const score = (hit._score !== undefined && hit._score !== null && hit._score !== 1.0)
      ? hit._score
      : (typeof src.confiabilidad === 'number' ? src.confiabilidad : 0);
    const imgMinioObjectName = src.img_minio_object_name || '';
    return {
      id: hit._id,
      camara: src.camara || '',
      camara_id: src.camara_id,
      camaraIdNx: src.camara_id_nx?.trim() || undefined,
      timestamp: parseUtcDate(src.timestamp),
      timestampReal: toEpochMs(src.timestamp_real),
      confiabilidad: score,
      imgMinioObjectName,
      urlImg: imgMinioObjectName,
      edad: src.edad || '',
      genero: src.genero || '',
      colores: MetadataMapper.toDomainColors(src.colores),
      reconocimiento: src.reconocimiento || '',
      embedding: src.embedding
    };
  }

  static toDomainOtro(hit: OsHit<OsOtroDto>): MetaOtro {
    const src = hit._source;
    const score = (hit._score !== undefined && hit._score !== null && hit._score !== 1.0)
      ? hit._score
      : (typeof src.confiabilidad === 'number' ? src.confiabilidad : 0);
    const imgMinioObjectName = src.img_minio_object_name || '';
    return {
      id: hit._id,
      camara: src.camara || '',
      camara_id: src.camara_id,
      camaraIdNx: src.camara_id_nx?.trim() || undefined,
      timestamp: parseUtcDate(src.timestamp),
      timestampReal: toEpochMs(src.timestamp_real),
      confiabilidad: score,
      imgMinioObjectName,
      urlImg: imgMinioObjectName,
      tipoObjeto: src.tipo_objeto || '',
      colores: MetadataMapper.toDomainColors(src.colores),
      embedding: src.embedding
    };
  }

  static toDomain(index: MetaIndexName, hit: OsHit<any>): MetaRecord {
    switch (index) {
      case 'personas':
        return MetadataMapper.toDomainPersona(hit);
      case 'vehiculos':
        return MetadataMapper.toDomainVehiculo(hit);
      case 'rostros':
        return MetadataMapper.toDomainRostro(hit);
      case 'otros':
        return MetadataMapper.toDomainOtro(hit);
      default:
        throw new Error(`Unknown index: ${index}`);
    }
  }
}
