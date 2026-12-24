# Frontend

- Components and routes call `src/services/`, never `src/services/transport/` directly
- Wire types in `src/services/types.ts` mirror `docs/openapi.yaml`; change both together
- When a business rule changes in `backend/`, update the mock backend in `src/services/transport/` to match
- `src/routeTree.gen.ts` is generated; don't edit it
- Before finishing, run `npm run lint`, `npm run typecheck`, and `npm run build`
