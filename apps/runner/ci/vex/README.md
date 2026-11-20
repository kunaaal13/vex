# Vex native CI image

Build this image on the dedicated Linux worker from a reviewed Vex commit. Set `VEX_TRUSTED_SHA` to that full commit SHA. Set `VEX_BUN_BASE` to a pinned official `oven/bun` image matching the version in that commit's `package.json`. Set `VEX_NODE_BASE` to a pinned official, full Node 22 or newer Linux image with Git. Use the worker's CPU architecture.

```sh
(
  set -eu
  vex_ci_context=$(mktemp -d)
  trap 'rm -rf "$vex_ci_context"' EXIT
  mkdir "$vex_ci_context/source"
  git archive --format=tar "$VEX_TRUSTED_SHA" >"$vex_ci_context/source.tar"
  tar -xf "$vex_ci_context/source.tar" -C "$vex_ci_context/source"
  podman pull "$VEX_BUN_BASE"
  podman pull "$VEX_NODE_BASE"
  podman build --pull=never --iidfile "$vex_ci_context/image-id" \
    --build-arg BUN_BASE="$VEX_BUN_BASE" --build-arg NODE_BASE="$VEX_NODE_BASE" \
    -f "$vex_ci_context/source/apps/runner/ci/vex/Containerfile" "$vex_ci_context/source"
  cat "$vex_ci_context/image-id"
)
```

The build needs access to the package registry. The archived context contains tracked files from the selected commit. The final image contains the frozen dependencies, their input fingerprints, and the fixed CI recipe.

Pass the printed image ID to `vex ci --image`. The recipe checks that the job's dependency manifests, lockfiles, Bun policy, and patches match the image. It runs Vex's format, lint, type, and test checks, build, and API runtime smoke inside the offline job. A change to those dependency inputs requires a new image prepared from a trusted revision.
