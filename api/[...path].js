/* The ONLY Vercel Function: every /api/* request lands here (catch-all route) and goes to the
 * internal router in server-lib/app.js. One function keeps cold starts and the function count low.
 * Plain Node (req, res) handler on the Node.js runtime. */
import { createHandler } from '../server-lib/app.js';

const handler = createHandler(process.env);

export default function brickBattleApi(req, res) {
  return handler(req, res);
}
