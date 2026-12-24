import { transmitBy } from "./transmit";

/** scp-1000 grips `at` and lays its palm on their forehead, then shoves them off: see `transmitBy` */
export function transmit(w: JshCli.WorldState, opts: JshCli.TouchOpts) {
  return transmitBy(w, opts, "scp_1000_transmit");
}
