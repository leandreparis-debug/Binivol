import { rethrowUnexpected } from "./unexpected";

/**
 * The only way to write a route of the application: an unexpected error leaves it
 * without any value (`unexpected.ts`). An architecture test fails otherwise.
 * `place`: the path, for the log. The route still checks the session itself.
 */
export function defineRoute<C = void>(
  place: string,
  handler: (request: Request, context: C) => Promise<Response>,
): (request: Request, context: C) => Promise<Response> {
  return async function route(request, context) {
    try {
      return await handler(request, context);
    } catch (error) {
      return rethrowUnexpected(error, `route ${place}`);
    }
  };
}
