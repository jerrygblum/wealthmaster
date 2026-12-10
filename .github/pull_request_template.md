Closes #

## Change

Describe the problem and resulting behavior.

## Validation

Record commands and results, including any checks left to CI.

## Owner testing

- Staging URL:
- Tested commit SHA:
- Steps and expected results:

## Operations

Describe migrations, configuration changes, and recovery implications, or state none.

Owner: test this exact revision on staging, then comment `/approve FULL_COMMIT_SHA` to authorize the automation to merge. Any subsequent code change requires another test and approval. Production updates after main CI and image publishing succeed. A manual merge also authorizes deployment.
