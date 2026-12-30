import {
  MetaIndexName,
  MetaImageSearchIndex,
  MetaRecord,
  MetaBaseRecord,
  MetaPersona,
  MetaVehiculo,
  MetaRostro,
  MetaOtro,
  MetaColor,
  MetaPostura,
  buildSyntheticImageSearchId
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
  OsPosturaDto,
  ExtraImageSearchBaseDto,
  ExtraFaceSearchDto,
  ExtraPersonSearchDto,
  ExtraVehicleSearchDto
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
      postura: typeof dto?.postura === 'string' ? dto.postura.trim() : '',
      conteo: typeof dto?.conteo === 'number' ? dto.conteo : 0
    };
  }

  static toDomainPosturas(raw: any): MetaPostura[] {
    if (!Array.isArray(raw)) return [];
    return raw
      .filter(item => item !== null && item !== undefined && typeof item === 'object')
      .map(item => MetadataMapper.toDomainPostura(item))
      .filter(item => item.postura.length > 0);
  }

  static toDomainPersona(hit: OsHit<OsPersonaDto>): MetaPersona {
    const src = hit._source;
    const imgMinioObjectName = src.img_minio_object_name || '';
    return {
      id: hit._id,
      camara: src.camara || '',
      camara_id: src.camara_id,
      camaraIdNx: src.camara_id_nx?.trim() || undefined,
      timestamp: parseUtcDate(src.timestamp),
      timestampReal: toEpochMs(src.timestamp_real),
      confiabilidad: typeof src.confiabilidad === 'number' ? src.confiabilidad : 0,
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
    const imgMinioObjectName = src.img_minio_object_name || '';
    const imgPlateCropMinioObjectName = src.img_plate_crop_minio_object_name || '';
    return {
      id: hit._id,
      camara: src.camara || '',
      camara_id: src.camara_id,
      camaraIdNx: src.camara_id_nx?.trim() || undefined,
      timestamp: parseUtcDate(src.timestamp),
      timestampReal: toEpochMs(src.timestamp_real),
      confiabilidad: typeof src.confiabilidad === 'number' ? src.confiabilidad : 0,
      imgMinioObjectName,
      imgPlateCropMinioObjectName,
      urlImg: imgMinioObjectName,
      tipoObjeto: src.tipo_objeto || '',
      colores: MetadataMapper.toDomainColors(src.colores),
      reconocimiento: src.reconocimiento || '',
      ...MetadataMapper.toDomainVehicleModel(src),
      embedding: src.embedding
    };
  }

  /** Marca y modelo (mapping v4): solo se incluyen si el backend los calculó. */
  private static toDomainVehicleModel(src: {
    marca?: string | null; marca_confianza?: number | null;
    modelo_vehiculo?: string | null; modelo_vehiculo_confianza?: number | null;
  }): Pick<MetaVehiculo, 'marca' | 'marcaConfianza' | 'modeloVehiculo' | 'modeloVehiculoConfianza'> {
    const marca = src.marca?.trim();
    const modelo = src.modelo_vehiculo?.trim();
    return {
      ...(marca ? { marca } : {}),
      ...(marca && typeof src.marca_confianza === 'number' ? { marcaConfianza: src.marca_confianza } : {}),
      ...(modelo ? { modeloVehiculo: modelo } : {}),
      ...(modelo && typeof src.modelo_vehiculo_confianza === 'number' ? { modeloVehiculoConfianza: src.modelo_vehiculo_confianza } : {})
    };
  }

  static toDomainRostro(hit: OsHit<OsRostroDto>): MetaRostro {
    const src = hit._source;
    const imgMinioObjectName = src.img_minio_object_name || '';
    return {
      id: hit._id,
      camara: src.camara || '',
      camara_id: src.camara_id,
      camaraIdNx: src.camara_id_nx?.trim() || undefined,
      timestamp: parseUtcDate(src.timestamp),
      timestampReal: toEpochMs(src.timestamp_real),
      confiabilidad: typeof src.confiabilidad === 'number' ? src.confiabilidad : 0,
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
    const imgMinioObjectName = src.img_minio_object_name || '';
    return {
      id: hit._id,
      camara: src.camara || '',
      camara_id: src.camara_id,
      camaraIdNx: src.camara_id_nx?.trim() || undefined,
      timestamp: parseUtcDate(src.timestamp),
      timestampReal: toEpochMs(src.timestamp_real),
      confiabilidad: typeof src.confiabilidad === 'number' ? src.confiabilidad : 0,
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

  /** Resultado de "Buscar similares": el `_score` k-NN es el mismo valor que `confidence` del backend. */
  static toDomainFromSimilar(index: MetaImageSearchIndex, hit: OsHit<any>): MetaRecord {
    return { ...MetadataMapper.toDomain(index, hit), confidence: MetadataMapper.toConfidence(hit._score) };
  }

  /** Acota a 0–1: el k-NN puede devolver 1.0000001 para una imagen idéntica. */
  private static toConfidence(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : undefined;
  }

  static toDomainFromImageSearch(
    index: MetaImageSearchIndex,
    dto: ExtraImageSearchBaseDto,
    idx: number
  ): MetaRecord {
    const imgObjectName = dto.img_minio_object_name || dto.url_img || '';
    const confiabilidad =
      typeof dto.confiabilidad === 'number'
        ? dto.confiabilidad
        : (typeof dto.similitud === 'number' ? dto.similitud : 0);

    const base: MetaBaseRecord = {
      id: dto.id || dto._id || buildSyntheticImageSearchId(index, idx),
      camara: dto.camara || '',
      camara_id: dto.camara_id || undefined,
      camaraIdNx: typeof dto.camara_id_nx === 'string' ? dto.camara_id_nx.trim() || undefined : undefined,
      timestamp: parseUtcDate(dto.timestamp ?? undefined),
      timestampReal: toEpochMs(typeof dto.timestamp_real === 'string' ? dto.timestamp_real : undefined),
      confiabilidad,
      confidence: MetadataMapper.toConfidence(dto.confidence),
      imgMinioObjectName: imgObjectName,
      urlImg: imgObjectName,
      embedding: Array.isArray(dto.embedding) && dto.embedding.length > 0 ? dto.embedding : undefined
    };

    const colores = MetadataMapper.toDomainColors(dto.colores);

    switch (index) {
      case 'rostros': {
        const faceDto = dto as ExtraFaceSearchDto;
        return {
          ...base,
          edad: faceDto.edad || '',
          genero: faceDto.genero || '',
          colores,
          reconocimiento: faceDto.reconocimiento || ''
        } satisfies MetaRostro;
      }
      case 'personas': {
        const personDto = dto as ExtraPersonSearchDto;
        return {
          ...base,
          tipoObjeto: personDto.tipo_objeto || '',
          edad: personDto.edad || '',
          genero: personDto.genero || '',
          colores,
          posturas: MetadataMapper.toDomainPosturas(personDto.posturas)
        } satisfies MetaPersona;
      }
      case 'vehiculos': {
        const vehicleDto = dto as ExtraVehicleSearchDto;
        return {
          ...base,
          tipoObjeto: vehicleDto.tipo_objeto || '',
          colores,
          reconocimiento: vehicleDto.reconocimiento || '',
          imgPlateCropMinioObjectName: vehicleDto.img_plate_crop_minio_object_name || '',
          ...MetadataMapper.toDomainVehicleModel(vehicleDto)
        } satisfies MetaVehiculo;
      }
    }
  }
}
