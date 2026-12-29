import { getConnection } from "./get-connection.ts";
import { getStar } from "./get-star.ts";

/** Every tool an agent can list and call. */
export const tools = [getConnection, getStar];
