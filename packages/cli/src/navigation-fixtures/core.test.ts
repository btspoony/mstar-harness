import { defineGroupMatrix } from "../../test/support/navigation-group-matrix.js";
import { PROBES } from "./fixture-matrix.test-support.js";

defineGroupMatrix("core producer and classification outcomes", Object.keys(PROBES), PROBES);
