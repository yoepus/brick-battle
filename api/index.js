/* The ONLY Vercel Function. vercel.json rewrites every /api/* request here, whatever its depth
 * (a catch-all file name like [...path].js only matched ONE path segment on Vercel, so
 * /api/admin/login and /api/rooms/<code>/signal never reached the code). The internal router in
 * server-lib/app.js does the rest. Plain Node (req, res) handler on the Node.js runtime. */
import { createHandler } from '../server-lib/app.js';

const handler = createHandler(process.env);

export default function brickBattleApi(req, res) {
  return handler(req, res);
}
