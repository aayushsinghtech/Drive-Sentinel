# Running on Condense

[Condense](https://www.condense.io) is a managed, Kafka-native streaming
platform for mobility data. DriveSentinel's pipeline was designed around it for
the Configure 2026 hackathon: ingestion, processing, transformation and routing
all happen as stages between Kafka topics.

## How the pieces map

This is how the stages fit Condense's model. Check the Condense docs for the current deployment steps.

| DriveSentinel | On Condense |
|---|---|
| `drivesentinel.simulator` | input source producing to `<prefix>.telemetry.raw` |
| `drivesentinel.stages.normalize` | custom transform application |
| `drivesentinel.stages.detect` | custom transform application |
| `drivesentinel.stages.score` | custom transform application |
| `drivesentinel.stages.route` | custom transform application, plus an outbound webhook |
| the five topics | topics in your team's workspace, all with your team prefix |
| `drivesentinel.api` + dashboard | hosted anywhere; reads the output topics |

That's 6 deployable pieces, inside the hackathon's limit of 10 connectors per workspace.

## Connecting

Every component reads its connection settings from the environment.
Copy [`.env.example`](../.env.example) and fill in the values from your
workspace. Never commit them.

```bash
KAFKA_BOOTSTRAP_SERVERS=<broker list from your workspace>
KAFKA_SECURITY_PROTOCOL=SASL_SSL
KAFKA_SASL_MECHANISM=<mechanism from your workspace>
KAFKA_SASL_USERNAME=<username>
KAFKA_SASL_PASSWORD=<password>
TOPIC_PREFIX=<your team prefix>
```

Then run each piece on its own, for example:

```bash
python -m drivesentinel.simulator
python -m drivesentinel.stages.normalize
python -m drivesentinel.stages.detect
python -m drivesentinel.stages.score
python -m drivesentinel.stages.route
uvicorn drivesentinel.api.server:app --port 8000
```

The `Dockerfile` builds one image that can run any of them; pick the command
per deployment, as `docker-compose.yml` does.

## After the event

The hackathon's shared cluster and topics were temporary. To keep the project
runnable for anyone, the default setup in this repository uses a local
[Redpanda](https://redpanda.com) broker, which speaks the Kafka protocol, so
`docker compose up` brings up the whole pipeline with no account needed.
