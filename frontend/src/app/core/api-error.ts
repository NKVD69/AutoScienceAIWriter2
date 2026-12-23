import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { catchError, throwError } from 'rxjs';

/** Toute erreur d'API, discriminée par `type`. Rien d'autre n'atteint les stores. */
export type ApiError =
  | { type: 'offline'; message: string }
  | { type: 'conflict'; message: string; code: string; currentState: string | null }
  | { type: 'not_found'; message: string }
  | { type: 'invalid'; message: string }
  | { type: 'server'; message: string };

export function toApiError(cause: unknown): ApiError {
  if (!(cause instanceof HttpErrorResponse)) {
    return isApiError(cause)
      ? cause
      : { type: 'server', message: 'Erreur inattendue de l’interface.' };
  }
  const corps = cause.error as { code?: string; message?: string; current_state?: string } | null;
  const message = corps?.message ?? 'Le service a répondu par une erreur sans explication.';
  switch (cause.status) {
    case 0:
    case 502:
    case 504:
      return {
        type: 'offline',
        message: 'Le service local ne répond pas. Vérifiez qu’il est démarré.',
      };
    case 409:
      return {
        type: 'conflict',
        message,
        code: corps?.code ?? 'STATE_CONFLICT',
        currentState: corps?.current_state ?? null,
      };
    case 404:
      return { type: 'not_found', message };
    case 400:
    case 422:
      return { type: 'invalid', message };
    default:
      return { type: 'server', message };
  }
}

function isApiError(valeur: unknown): valeur is ApiError {
  return typeof valeur === 'object' && valeur !== null && 'type' in valeur && 'message' in valeur;
}

export const apiErrorInterceptor: HttpInterceptorFn = (requete, suite) =>
  suite(requete).pipe(catchError((cause: unknown) => throwError(() => toApiError(cause))));
