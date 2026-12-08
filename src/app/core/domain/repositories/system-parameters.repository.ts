import { Observable } from 'rxjs';
import {
  SystemParametersResponse,
  SystemParametersUpdatePayload
} from '../entities/system-parameters.models';

export abstract class ISystemParametersRepository {
  abstract getSystemParameters(): Observable<SystemParametersResponse>;
  abstract updateSystemParameters(payload: SystemParametersUpdatePayload): Observable<SystemParametersResponse>;
}

