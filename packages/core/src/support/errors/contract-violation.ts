import { ErrorCode } from './error-code.ts'
import { HttpError } from './errors.ts'
import { HttpStatus } from '../http/status.ts'

const CONTRACT_VIOLATED = 'Response does not match its declared contract'

/** What a reply that breaks its route's declared contract is answered with. */
export const contractViolation = (): HttpError =>
  new HttpError(HttpStatus.InternalServerError, CONTRACT_VIOLATED, { code: ErrorCode.ResponseContractViolated })
