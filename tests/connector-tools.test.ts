import { describe, expect, it } from "vitest";
import { run, type Sent } from "./helpers/connector-run";

type Request = string | [request: string, body: unknown];

interface Connector {
  name: string;
  connector: string;
  env: Record<string, string>;
  /** The Authorization header every request must carry. */
  authorization?: string;
  replies?: Array<[addressPart: string, reply: unknown]>;
  /** A call to each tool, and every request it makes. */
  calls: Array<[tool: string, args: Record<string, unknown>, ...requests: Request[]]>;
}

const soql = (query: string) =>
  `GET https://qa.my.salesforce.com/services/data/v60.0/query?q=${encodeURIComponent(query)}`;

/** Tools whose request is known to be wrong. Each has a test at the end of this file. */
const KNOWN_WRONG = ["linear.list_projects"];

// Checked against the published API definitions of Google, Discord, Vercel, Resend and Linear.
// Look there, or in the service's docs, before you change a request here to match new code.
const CONNECTORS: Connector[] = [
  {
    name: "Discord",
    connector: "discord",
    env: { DISCORD_BOT_TOKEN: "synthetic", DISCORD_GUILD_ID: "9" },
    authorization: "Bot synthetic",
    calls: [
      ["health", {}, "GET https://discord.com/api/v10/users/@me"],
      [
        "list_guilds",
        { limit: 5, cursor: "7" },
        "GET https://discord.com/api/v10/users/@me/guilds?limit=5&after=7",
      ],
      ["get_guild", { guild_id: "1" }, "GET https://discord.com/api/v10/guilds/1?with_counts=true"],
      ["list_channels", {}, "GET https://discord.com/api/v10/guilds/9/channels"],
      [
        "create_channel",
        { name: "news", type: 0, topic: "All news", parent_id: "3" },
        [
          "POST https://discord.com/api/v10/guilds/9/channels",
          { name: "news", type: 0, topic: "All news", parent_id: "3" },
        ],
      ],
      [
        "edit_channel",
        { channel_id: "2", name: "n", topic: "Old" },
        ["PATCH https://discord.com/api/v10/channels/2", { name: "n", topic: "Old" }],
      ],
      ["delete_channel", { channel_id: "2" }, "DELETE https://discord.com/api/v10/channels/2"],
      [
        "send_message",
        { channel_id: "2", content: "Hi", embeds: [{ title: "T" }] },
        [
          "POST https://discord.com/api/v10/channels/2/messages",
          { content: "Hi", embeds: [{ title: "T" }] },
        ],
      ],
      [
        "get_messages",
        { channel_id: "2", limit: 5, before: "8" },
        "GET https://discord.com/api/v10/channels/2/messages?limit=5&before=8",
      ],
      [
        "create_thread",
        { channel_id: "2", name: "plan", auto_archive_duration: 60 },
        [
          "POST https://discord.com/api/v10/channels/2/threads",
          { name: "plan", auto_archive_duration: 60, type: 11 },
        ],
      ],
      [
        "create_thread",
        { channel_id: "2", name: "plan", message_id: "8" },
        ["POST https://discord.com/api/v10/channels/2/messages/8/threads", { name: "plan" }],
      ],
      ["list_roles", {}, "GET https://discord.com/api/v10/guilds/9/roles"],
      [
        "create_role",
        { name: "r", color: 255, hoist: true, mentionable: false },
        [
          "POST https://discord.com/api/v10/guilds/9/roles",
          { name: "r", color: 255, hoist: true, mentionable: false },
        ],
      ],
      [
        "add_reaction",
        { channel_id: "2", message_id: "8", emoji: "👍" },
        "PUT https://discord.com/api/v10/channels/2/messages/8/reactions/%F0%9F%91%8D/@me",
      ],
      [
        "create_webhook",
        { channel_id: "2", name: "w" },
        ["POST https://discord.com/api/v10/channels/2/webhooks", { name: "w" }],
      ],
      [
        "list_members",
        { limit: 5, cursor: "7" },
        "GET https://discord.com/api/v10/guilds/9/members?limit=5&after=7",
      ],
      ["get_channel", { channel_id: "2" }, "GET https://discord.com/api/v10/channels/2"],
      [
        "edit_role",
        { role_id: "4", name: "r", color: 255 },
        ["PATCH https://discord.com/api/v10/guilds/9/roles/4", { name: "r", color: 255 }],
      ],
      ["delete_role", { role_id: "4" }, "DELETE https://discord.com/api/v10/guilds/9/roles/4"],
      ["list_webhooks", { channel_id: "2" }, "GET https://discord.com/api/v10/channels/2/webhooks"],
    ],
  },
  {
    name: "Okta",
    connector: "okta",
    env: { OKTA_BASE_URL: "https://qa.okta.com", OKTA_API_TOKEN: "synthetic" },
    authorization: "SSWS synthetic",
    calls: [
      ["health", {}, "GET https://qa.okta.com/api/v1/users/me"],
      [
        "list_users",
        { limit: 5, after: "A", q: "ann" },
        "GET https://qa.okta.com/api/v1/users?limit=5&after=A&q=ann",
      ],
      ["get_user", { id: "ann@e.example" }, "GET https://qa.okta.com/api/v1/users/ann%40e.example"],
      [
        "create_user",
        { payload: { profile: { firstName: "Ann" } }, activate: false },
        ["POST https://qa.okta.com/api/v1/users?activate=false", { profile: { firstName: "Ann" } }],
      ],
      [
        "update_user",
        { id: "u1", payload: { profile: { firstName: "Ann" } } },
        ["POST https://qa.okta.com/api/v1/users/u1", { profile: { firstName: "Ann" } }],
      ],
    ],
  },
  {
    name: "Home Assistant",
    connector: "home-assistant",
    env: {
      HOME_ASSISTANT_URL: "https://home.example",
      HOME_ASSISTANT_TOKEN: "synthetic",
      HOME_ASSISTANT_ALLOWED_DOMAINS: "light",
    },
    authorization: "Bearer synthetic",
    replies: [
      ["/api/states/", { entity_id: "light.kitchen", state: "on" }],
      ["/api/states", []],
      ["/api/services/", []],
      ["/api/services", []],
    ],
    calls: [
      ["health", {}, "GET https://home.example/api/config"],
      ["list_entities", { domain: "light" }, "GET https://home.example/api/states"],
      [
        "get_state",
        { entityId: "light.kitchen" },
        "GET https://home.example/api/states/light.kitchen",
      ],
      ["list_services", { domain: "light" }, "GET https://home.example/api/services"],
      [
        "call_service",
        {
          domain: "light",
          service: "turn_on",
          entityIds: ["light.kitchen"],
          data: { brightness_pct: 40 },
          confirm: true,
        },
        [
          "POST https://home.example/api/services/light/turn_on",
          { brightness_pct: 40, entity_id: ["light.kitchen"] },
        ],
      ],
    ],
  },
  {
    name: "Blender",
    connector: "blender",
    env: {},
    calls: [
      ["health", {}, "GET http://127.0.0.1:17642/health"],
      [
        "open_scene",
        { filePath: "a.blend" },
        ["POST http://127.0.0.1:17642/open_scene", { filePath: "./a.blend" }],
      ],
      [
        "create_scene",
        { projectId: "p1", scenePath: "a.blend" },
        ["POST http://127.0.0.1:17642/create_scene", { projectId: "p1", scenePath: "./a.blend" }],
      ],
      [
        "import_model",
        { projectId: "p1", modelPath: "a.obj", preserveLayers: true },
        [
          "POST http://127.0.0.1:17642/import_model",
          { projectId: "p1", modelPath: "./a.obj", preserveLayers: true },
        ],
      ],
      [
        "assign_materials_by_layer",
        { projectId: "p1", materialMap: { Wall: "Brick" } },
        [
          "POST http://127.0.0.1:17642/assign_materials_by_layer",
          { projectId: "p1", materialMap: { Wall: "Brick" } },
        ],
      ],
      [
        "create_material",
        { projectId: "p1", name: "Brick", material: { roughness: 1 } },
        [
          "POST http://127.0.0.1:17642/create_material",
          { projectId: "p1", name: "Brick", material: { roughness: 1 } },
        ],
      ],
      [
        "setup_camera",
        { projectId: "p1", camera: { lens: 35 } },
        ["POST http://127.0.0.1:17642/setup_camera", { projectId: "p1", camera: { lens: 35 } }],
      ],
      [
        "setup_lighting",
        { projectId: "p1", lighting: { sun: 2 } },
        ["POST http://127.0.0.1:17642/setup_lighting", { projectId: "p1", lighting: { sun: 2 } }],
      ],
      [
        "set_render_engine",
        { projectId: "p1", engine: "CYCLES", samples: 64 },
        [
          "POST http://127.0.0.1:17642/set_render_engine",
          { projectId: "p1", engine: "CYCLES", samples: 64 },
        ],
      ],
      [
        "render_view",
        { projectId: "p1", outputPath: "a.png", cameraName: "C" },
        [
          "POST http://127.0.0.1:17642/render_view",
          { projectId: "p1", outputPath: "./a.png", cameraName: "C" },
        ],
      ],
      [
        "capture_viewport",
        { projectId: "p1", outputPath: "b.png" },
        [
          "POST http://127.0.0.1:17642/capture_viewport",
          { projectId: "p1", outputPath: "./b.png" },
        ],
      ],
      [
        "save_scene",
        { projectId: "p1", filePath: "a.blend" },
        ["POST http://127.0.0.1:17642/save_scene", { projectId: "p1", filePath: "./a.blend" }],
      ],
    ],
  },
  {
    name: "Rhino",
    connector: "rhino",
    env: {},
    calls: [
      ["health", {}, "GET http://127.0.0.1:17641/health"],
      [
        "create_project",
        { projectId: "p1", projectPath: "a.3dm", units: "meters" },
        [
          "POST http://127.0.0.1:17641/create_project",
          { projectId: "p1", projectPath: "./a.3dm", units: "meters" },
        ],
      ],
      [
        "open_project",
        { filePath: "a.3dm" },
        ["POST http://127.0.0.1:17641/open_project", { filePath: "./a.3dm" }],
      ],
      [
        "import_site_image",
        { projectId: "p1", imagePath: "a.png", scaleMeters: 50 },
        [
          "POST http://127.0.0.1:17641/import_site_image",
          { projectId: "p1", imagePath: "./a.png", scaleMeters: 50 },
        ],
      ],
      [
        "read_layers",
        { projectId: "p1" },
        ["POST http://127.0.0.1:17641/read_layers", { projectId: "p1" }],
      ],
      [
        "create_site_terrain",
        { projectId: "p1", terrain: { slope: 2 } },
        [
          "POST http://127.0.0.1:17641/create_site_terrain",
          { projectId: "p1", terrain: { slope: 2 } },
        ],
      ],
      [
        "create_setback_curves",
        { projectId: "p1", setbacks: { front: 5 } },
        [
          "POST http://127.0.0.1:17641/create_setback_curves",
          { projectId: "p1", setbacks: { front: 5 } },
        ],
      ],
      [
        "generate_massing",
        { projectId: "p1", brief: { floors: 2 } },
        ["POST http://127.0.0.1:17641/generate_massing", { projectId: "p1", brief: { floors: 2 } }],
      ],
      [
        "generate_floor_plan",
        { projectId: "p1", program: { rooms: 3 }, floors: 2 },
        [
          "POST http://127.0.0.1:17641/generate_floor_plan",
          { projectId: "p1", program: { rooms: 3 }, floors: 2 },
        ],
      ],
      [
        "place_doors_windows",
        { projectId: "p1", openings: { doors: 1 } },
        [
          "POST http://127.0.0.1:17641/place_doors_windows",
          { projectId: "p1", openings: { doors: 1 } },
        ],
      ],
      [
        "place_pool",
        { projectId: "p1", pool: { length: 8 } },
        ["POST http://127.0.0.1:17641/place_pool", { projectId: "p1", pool: { length: 8 } }],
      ],
      [
        "validate_model",
        { projectId: "p1" },
        ["POST http://127.0.0.1:17641/validate_model", { projectId: "p1" }],
      ],
      [
        "export_model",
        { projectId: "p1", outputPath: "a.obj", format: "obj" },
        [
          "POST http://127.0.0.1:17641/export_model",
          { projectId: "p1", outputPath: "./a.obj", format: "obj" },
        ],
      ],
      [
        "capture_viewport",
        { projectId: "p1", outputPath: "b.png" },
        [
          "POST http://127.0.0.1:17641/capture_viewport",
          { projectId: "p1", outputPath: "./b.png" },
        ],
      ],
      [
        "save_project",
        { projectId: "p1", filePath: "a.3dm" },
        ["POST http://127.0.0.1:17641/save_project", { projectId: "p1", filePath: "./a.3dm" }],
      ],
    ],
  },
  {
    name: "ComfyUI",
    connector: "comfyui",
    env: {},
    calls: [
      ["health", {}, "GET http://127.0.0.1:8188/system_stats"],
      ["list_workflows", {}],
      [
        "submit_workflow",
        { workflow: { "1": { class_type: "KSampler" } }, clientId: "c1" },
        [
          "POST http://127.0.0.1:8188/prompt",
          { prompt: { "1": { class_type: "KSampler" } }, client_id: "c1" },
        ],
      ],
      [
        "submit_flux_photoreal_pass",
        {
          workflow: { "1": { inputs: { text: "{{prompt}}" } } },
          prompt: "A house",
          clientId: "c1",
        },
        [
          "POST http://127.0.0.1:8188/prompt",
          { prompt: { "1": { inputs: { text: "A house" } } }, client_id: "c1" },
        ],
      ],
      ["get_job_status", { promptId: "j1" }, "GET http://127.0.0.1:8188/queue"],
      ["get_history", { promptId: "j1" }, "GET http://127.0.0.1:8188/history/j1"],
      ["collect_outputs", { promptId: "j1" }, "GET http://127.0.0.1:8188/history/j1"],
    ],
  },
  {
    name: "monday.com",
    connector: "monday",
    env: { MONDAY_API_TOKEN: "synthetic" },
    authorization: "synthetic",
    calls: [
      ["health", {}, ["POST https://api.monday.com/v2", { query: "query { me { id name } }" }]],
      [
        "list_boards",
        { limit: 5 },
        [
          "POST https://api.monday.com/v2",
          {
            query:
              "query Boards($limit: Int) { boards(limit: $limit) { id name state board_kind } }",
            variables: { limit: 5 },
          },
        ],
      ],
      [
        "get_board",
        { boardId: "12" },
        [
          "POST https://api.monday.com/v2",
          {
            query: "query Board($id: [ID!]) { boards(ids: $id) { id name state board_kind } }",
            variables: { id: [12] },
          },
        ],
      ],
    ],
  },
  {
    name: "Linear",
    connector: "linear",
    env: { LINEAR_API_KEY: "synthetic" },
    calls: [
      [
        "health",
        {},
        [
          "POST https://api.linear.app/graphql",
          { query: "query Viewer { viewer { id name email } }" },
        ],
      ],
      [
        "search_issues",
        { query: "bug", projectId: "p", teamId: "team", limit: 5 },
        [
          "POST https://api.linear.app/graphql",
          {
            query:
              "query Issues($first: Int, $after: String, $filter: IssueFilter) { issues(first: $first, after: $after, filter: $filter) { nodes { id title identifier url state { id name } project { id name } team { id name } } pageInfo { hasNextPage endCursor } } }",
            variables: {
              first: 5,
              filter: {
                title: { contains: "bug" },
                project: { id: { eq: "p" } },
                team: { id: { eq: "team" } },
              },
            },
          },
        ],
      ],
      [
        "get_issue",
        { id: "ENG-1" },
        [
          "POST https://api.linear.app/graphql",
          {
            query:
              "query Issue($id: String!) { issue(id: $id) { id title identifier url description state { id name } project { id name } team { id name } assignee { id name email } } }",
            variables: { id: "ENG-1" },
          },
        ],
      ],
      ["describe_objects", {}],
    ],
  },
  {
    name: "Vercel",
    connector: "vercel",
    env: { VERCEL_TOKEN: "synthetic" },
    authorization: "Bearer synthetic",
    calls: [
      ["health", {}, "GET https://api.vercel.com/v2/user"],
      [
        "list_projects",
        { limit: 5, teamId: "team" },
        "GET https://api.vercel.com/v9/projects?limit=5&teamId=team",
      ],
      ["get_project", { projectId: "p" }, "GET https://api.vercel.com/v9/projects/p"],
      [
        "list_deployments",
        { projectId: "p", limit: 5, teamId: "team" },
        "GET https://api.vercel.com/v6/deployments?projectId=p&limit=5&teamId=team",
      ],
      ["get_deployment", { deploymentId: "d" }, "GET https://api.vercel.com/v13/deployments/d"],
    ],
  },
  {
    name: "HubSpot",
    connector: "hubspot",
    env: { HUBSPOT_ACCESS_TOKEN: "synthetic" },
    authorization: "Bearer synthetic",
    calls: [
      ["health", {}, "GET https://api.hubapi.com/account-info/v3/details"],
      [
        "search_objects",
        {
          objectType: "contacts",
          filterGroups: [
            { filters: [{ propertyName: "email", operator: "EQ", value: "a@e.example" }] },
          ],
          properties: ["email"],
          limit: 5,
          after: "5",
        },
        [
          "POST https://api.hubapi.com/crm/v3/objects/contacts/search",
          {
            filterGroups: [
              { filters: [{ propertyName: "email", operator: "EQ", value: "a@e.example" }] },
            ],
            properties: ["email"],
            limit: 5,
            after: "5",
          },
        ],
      ],
      [
        "get_object",
        { objectType: "contacts", id: "12", properties: ["email", "firstname"] },
        "GET https://api.hubapi.com/crm/v3/objects/contacts/12?properties=email%2Cfirstname",
      ],
      [
        "create_object",
        { objectType: "contacts", properties: { firstname: "Ann" } },
        [
          "POST https://api.hubapi.com/crm/v3/objects/contacts",
          { properties: { firstname: "Ann" } },
        ],
      ],
      [
        "update_object",
        {
          idempotencyKey: "k-0123456789abcdef",
          objectType: "contacts",
          id: "12",
          properties: { firstname: "Ann" },
        },
        [
          "PATCH https://api.hubapi.com/crm/v3/objects/contacts/12",
          { properties: { firstname: "Ann" } },
        ],
        "GET https://api.hubapi.com/crm/v3/objects/contacts/12?properties=firstname",
      ],
      ["describe_objects", {}],
    ],
  },
  {
    name: "Resend",
    connector: "resend",
    env: { RESEND_API_KEY: "synthetic" },
    authorization: "Bearer synthetic",
    calls: [
      ["health", {}, "GET https://api.resend.com/webhooks?limit=1"],
      [
        "send_email",
        {
          from: "a@e.example",
          to: "b@e.example",
          subject: "S",
          text: "T",
          cc: "c@e.example",
          reply_to: "d@e.example",
          tags: [{ name: "n", value: "v" }],
          scheduled_at: "2026-12-01T10:00:00Z",
        },
        [
          "POST https://api.resend.com/emails",
          {
            from: "a@e.example",
            to: ["b@e.example"],
            subject: "S",
            text: "T",
            cc: ["c@e.example"],
            reply_to: ["d@e.example"],
            tags: [{ name: "n", value: "v" }],
            scheduled_at: "2026-12-01T10:00:00Z",
          },
        ],
      ],
      [
        "list_webhooks",
        { limit: 5, after: "w1" },
        "GET https://api.resend.com/webhooks?limit=5&after=w1",
      ],
      [
        "create_webhook",
        { endpoint: "https://e.example/hook", events: ["email.sent"] },
        [
          "POST https://api.resend.com/webhooks",
          { endpoint: "https://e.example/hook", events: ["email.sent"] },
        ],
      ],
      ["delete_webhook", { id: "w1" }, "DELETE https://api.resend.com/webhooks/w1"],
      ["get_received_email", { email_id: "e1" }, "GET https://api.resend.com/emails/receiving/e1"],
    ],
  },
  {
    name: "Maps with OpenStreetMap",
    connector: "maps",
    env: {},
    replies: [
      [
        "nominatim",
        [
          {
            osm_type: "node",
            osm_id: 123,
            lat: "1.5",
            lon: "2.5",
            name: "Cafe",
            display_name: "Cafe",
          },
        ],
      ],
      ["osrm", { routes: [{ distance: 10, duration: 20 }] }],
    ],
    calls: [
      ["health", {}],
      [
        "search_places",
        { query: "cafe", location: { latitude: 1.5, longitude: 2.5 } },
        "GET https://nominatim.openstreetmap.org/search?format=jsonv2&q=cafe&limit=5&addressdetails=1&extratags=1&namedetails=1&bounded=1&viewbox=2.486520713360256%2C1.5134746676248652%2C2.513479286639744%2C1.4865253323751348",
      ],
      [
        "place_details",
        { placeId: "osm:way:5" },
        "GET https://nominatim.openstreetmap.org/lookup?format=jsonv2&osm_ids=W5&addressdetails=1&extratags=1",
      ],
      [
        "route",
        {
          origin: { latitude: 1.5, longitude: 2.5 },
          destination: { latitude: 3.5, longitude: 4.5 },
        },
        "GET https://router.project-osrm.org/route/v1/foot/2.5,1.5;4.5,3.5?overview=false&alternatives=false&steps=false",
      ],
      [
        "rank_nearby_options",
        { query: "bar", location: { latitude: 1.5, longitude: 2.5 } },
        "GET https://nominatim.openstreetmap.org/search?format=jsonv2&q=bar&limit=5&addressdetails=1&extratags=1&namedetails=1&bounded=1&viewbox=2.486520713360256%2C1.5134746676248652%2C2.513479286639744%2C1.4865253323751348",
        "GET https://router.project-osrm.org/route/v1/foot/2.5,1.5;2.5,1.5?overview=false&alternatives=false&steps=false",
      ],
      ["timezone", { timeZone: "Europe/Paris", timestamp: "2026-12-01T10:00:00Z" }],
    ],
  },
  {
    name: "Maps with Google",
    connector: "maps",
    env: { COWORK_MAPS_PROVIDER: "google", GOOGLE_MAPS_API_KEY: "synthetic" },
    replies: [
      [
        "timezone",
        {
          status: "OK",
          timeZoneId: "Europe/Paris",
          timeZoneName: "CET",
          rawOffset: 3600,
          dstOffset: 0,
        },
      ],
    ],
    calls: [
      ["health", {}],
      [
        "search_places",
        {
          query: "cafe",
          location: { latitude: 1.5, longitude: 2.5 },
          radiusMeters: 500,
          maxResults: 3,
          openNow: true,
        },
        [
          "POST https://places.googleapis.com/v1/places:searchText",
          {
            textQuery: "cafe",
            maxResultCount: 3,
            locationBias: { circle: { center: { latitude: 1.5, longitude: 2.5 }, radius: 500 } },
            openNow: true,
          },
        ],
      ],
      [
        "place_details",
        { placeId: "google:abc" },
        "GET https://places.googleapis.com/v1/places/abc",
      ],
      [
        "route",
        {
          origin: { latitude: 1.5, longitude: 2.5 },
          destination: { latitude: 3.5, longitude: 4.5 },
        },
        [
          "POST https://routes.googleapis.com/directions/v2:computeRoutes",
          {
            origin: { location: { latLng: { latitude: 1.5, longitude: 2.5 } } },
            destination: { location: { latLng: { latitude: 3.5, longitude: 4.5 } } },
            travelMode: "WALK",
          },
        ],
      ],
      [
        "rank_nearby_options",
        { query: "bar", location: { latitude: 1.5, longitude: 2.5 } },
        [
          "POST https://places.googleapis.com/v1/places:searchText",
          {
            textQuery: "bar",
            maxResultCount: 5,
            locationBias: { circle: { center: { latitude: 1.5, longitude: 2.5 }, radius: 1500 } },
          },
        ],
      ],
      [
        "timezone",
        { location: { latitude: 1.5, longitude: 2.5 }, timestamp: "2026-12-01T10:00:00Z" },
        "GET https://maps.googleapis.com/maps/api/timezone/json?location=1.5%2C2.5&timestamp=1796119200&key=synthetic",
      ],
    ],
  },
  {
    name: "Salesforce",
    connector: "salesforce",
    env: {
      SALESFORCE_INSTANCE_URL: "https://qa.my.salesforce.com",
      SALESFORCE_ACCESS_TOKEN: "synthetic",
    },
    authorization: "Bearer synthetic",
    replies: [
      ["parameterizedSearch", { searchRecords: [] }],
      [
        "query?q=",
        { records: [{ Id: "001000000000001AAA", Name: "ACME" }], totalSize: 1, done: true },
      ],
    ],
    calls: [
      [
        "search_crm",
        { term: "ACME", objects: ["Account"], limit: 2 },
        "GET https://qa.my.salesforce.com/services/data/v60.0/parameterizedSearch/?q=ACME&in=NAME&defaultLimit=3&sobject=Account&Account.fields=Id%2CName%2CIndustry%2CType",
      ],
      [
        "attention",
        { limit: 2 },
        soql(
          "SELECT Id, CaseNumber, Subject, AccountId, Priority, Status, IsEscalated, OwnerId, LastModifiedDate, Owner.Name FROM Case WHERE IsClosed = false AND IsEscalated = true ORDER BY LastModifiedDate DESC, Id ASC LIMIT 3",
        ),
        soql(
          "SELECT Id, Subject, WhatId, ActivityDate, Priority, Status, OwnerId, LastModifiedDate, Owner.Name FROM Task WHERE IsClosed = false AND ActivityDate < TODAY ORDER BY ActivityDate ASC, Id ASC LIMIT 3",
        ),
        soql(
          "SELECT Id, Name, AccountId, StageName, Amount, CloseDate, NextStep, OwnerId, LastModifiedDate, Owner.Name FROM Opportunity WHERE IsClosed = false AND NextStep = null AND (CloseDate <= TODAY OR CloseDate = NEXT_N_DAYS:14) ORDER BY CloseDate ASC, Id ASC LIMIT 3",
        ),
      ],
      [
        "find_records",
        { object: "Account", term: "ACME", limit: 2 },
        soql(
          "SELECT Id, Name, Industry, Type, OwnerId, LastModifiedDate, Owner.Name FROM Account WHERE Name LIKE 'ACME%' ORDER BY LastModifiedDate DESC, Id ASC LIMIT 3",
        ),
      ],
      [
        "account_brief",
        { accountId: "001000000000001AAA", limit: 2 },
        soql(
          "SELECT Id, Name, Industry, Type, OwnerId, LastModifiedDate, Owner.Name FROM Account WHERE Id = '001000000000001AAA' ORDER BY LastModifiedDate DESC, Id ASC LIMIT 2",
        ),
        soql(
          "SELECT Id, Name, Title, AccountId, OwnerId, LastModifiedDate, Owner.Name FROM Contact WHERE AccountId = '001000000000001AAA' ORDER BY LastModifiedDate DESC, Id ASC LIMIT 3",
        ),
        soql(
          "SELECT Id, Name, AccountId, StageName, Amount, CloseDate, NextStep, OwnerId, LastModifiedDate, Owner.Name FROM Opportunity WHERE AccountId = '001000000000001AAA' AND IsClosed = false ORDER BY CloseDate ASC, Id ASC LIMIT 3",
        ),
        soql(
          "SELECT Id, CaseNumber, Subject, AccountId, Priority, Status, IsEscalated, OwnerId, LastModifiedDate, Owner.Name FROM Case WHERE AccountId = '001000000000001AAA' AND IsClosed = false ORDER BY LastModifiedDate DESC, Id ASC LIMIT 3",
        ),
        soql(
          "SELECT Id, Subject, WhatId, ActivityDate, Priority, Status, OwnerId, LastModifiedDate, Owner.Name FROM Task WHERE AccountId = '001000000000001AAA' AND IsClosed = false ORDER BY ActivityDate ASC NULLS LAST, Id ASC LIMIT 3",
        ),
      ],
      [
        "work_queue",
        { queue: "leads", limit: 2 },
        soql(
          "SELECT Id, Name, Company, Status, OwnerId, LastModifiedDate, Owner.Name FROM Lead WHERE IsConverted = false ORDER BY CreatedDate DESC, Id ASC LIMIT 3",
        ),
      ],
      ["health", {}, "GET https://qa.my.salesforce.com/services/data/v60.0/limits"],
      ["list_objects", {}, "GET https://qa.my.salesforce.com/services/data/v60.0/sobjects"],
      [
        "describe_object",
        { object: "Account" },
        "GET https://qa.my.salesforce.com/services/data/v60.0/sobjects/Account/describe",
      ],
      [
        "get_record",
        { object: "Account", id: "001000000000001AAA", fields: ["Id", "Name"] },
        "GET https://qa.my.salesforce.com/services/data/v60.0/sobjects/Account/001000000000001AAA?fields=Id%2CName",
      ],
      [
        "search_records",
        { soql: "SELECT Id FROM Account", limit: 5 },
        soql("SELECT Id FROM Account LIMIT 5"),
      ],
      [
        "create_record",
        { object: "Account", fields: { Name: "ACME" } },
        [
          "POST https://qa.my.salesforce.com/services/data/v60.0/sobjects/Account",
          { Name: "ACME" },
        ],
      ],
      [
        "update_record",
        {
          object: "Account",
          id: "001000000000001AAA",
          fields: { Name: "ACME" },
          idempotencyKey: "k-0123456789abcdef",
        },
        [
          "PATCH https://qa.my.salesforce.com/services/data/v60.0/sobjects/Account/001000000000001AAA",
          { Name: "ACME" },
        ],
        "GET https://qa.my.salesforce.com/services/data/v60.0/sobjects/Account/001000000000001AAA?fields=Id%2CName",
      ],
      [
        "describe_objects",
        {},
        "GET https://qa.my.salesforce.com/services/data/v60.0/sobjects/Account/describe",
        "GET https://qa.my.salesforce.com/services/data/v60.0/sobjects/Contact/describe",
        "GET https://qa.my.salesforce.com/services/data/v60.0/sobjects/Lead/describe",
        "GET https://qa.my.salesforce.com/services/data/v60.0/sobjects/Opportunity/describe",
        "GET https://qa.my.salesforce.com/services/data/v60.0/sobjects/Case/describe",
        "GET https://qa.my.salesforce.com/services/data/v60.0/sobjects/Task/describe",
      ],
    ],
  },
  {
    name: "Google Workspace",
    connector: "google-workspace",
    env: { GOOGLE_ACCESS_TOKEN: "synthetic" },
    authorization: "Bearer synthetic",
    replies: [["/v1/documents", { documentId: "D", body: { content: [{ endIndex: 5 }] } }]],
    calls: [
      ["health", {}, "GET https://www.googleapis.com/drive/v3/about?fields=user"],
      [
        "sheets_create",
        { title: "S", sheets: ["One"] },
        [
          "POST https://sheets.googleapis.com/v4/spreadsheets",
          { properties: { title: "S" }, sheets: [{ properties: { title: "One" } }] },
        ],
      ],
      ["sheets_get", { spreadsheetId: "S" }, "GET https://sheets.googleapis.com/v4/spreadsheets/S"],
      [
        "sheets_values_get",
        { spreadsheetId: "S", range: "One!A1:B2" },
        "GET https://sheets.googleapis.com/v4/spreadsheets/S/values/One!A1%3AB2?majorDimension=ROWS",
      ],
      [
        "sheets_values_update",
        { spreadsheetId: "S", range: "One!A1", values: [["a", "b"]] },
        [
          "PUT https://sheets.googleapis.com/v4/spreadsheets/S/values/One!A1?valueInputOption=USER_ENTERED",
          { range: "One!A1", majorDimension: "ROWS", values: [["a", "b"]] },
        ],
      ],
      [
        "sheets_values_append",
        { spreadsheetId: "S", range: "One!A1", values: [["a"]], valueInputOption: "RAW" },
        [
          "POST https://sheets.googleapis.com/v4/spreadsheets/S/values/One!A1:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS",
          { range: "One!A1", majorDimension: "ROWS", values: [["a"]] },
        ],
      ],
      [
        "sheets_values_clear",
        { spreadsheetId: "S", range: "One!A1" },
        ["POST https://sheets.googleapis.com/v4/spreadsheets/S/values/One!A1:clear", {}],
      ],
      [
        "docs_create",
        { title: "D", content: "Hello" },
        ["POST https://docs.googleapis.com/v1/documents", { title: "D" }],
        [
          "POST https://docs.googleapis.com/v1/documents/D:batchUpdate",
          { requests: [{ insertText: { location: { index: 1 }, text: "Hello" } }] },
        ],
      ],
      ["docs_get", { documentId: "D" }, "GET https://docs.googleapis.com/v1/documents/D"],
      [
        "docs_append_text",
        { documentId: "D", text: "More" },
        "GET https://docs.googleapis.com/v1/documents/D",
        [
          "POST https://docs.googleapis.com/v1/documents/D:batchUpdate",
          { requests: [{ insertText: { location: { index: 4 }, text: "More" } }] },
        ],
      ],
      [
        "chat_spaces_list",
        { pageSize: 5, filter: 'spaceType = "SPACE"' },
        "GET https://chat.googleapis.com/v1/spaces?pageSize=5&filter=spaceType+%3D+%22SPACE%22",
      ],
      [
        "chat_messages_list",
        { spaceName: "spaces/A", pageSize: 5 },
        "GET https://chat.googleapis.com/v1/spaces/A/messages?pageSize=5&orderBy=createTime+DESC",
      ],
      [
        "chat_messages_create",
        { spaceName: "spaces/A", text: "Hi" },
        ["POST https://chat.googleapis.com/v1/spaces/A/messages", { text: "Hi" }],
      ],
      [
        "drive_files_list",
        { query: "name = 'a'", pageSize: 5 },
        "GET https://www.googleapis.com/drive/v3/files?pageSize=5&fields=files%28id%2Cname%2CmimeType%2CmodifiedTime%2Csize%2CwebViewLink%29&orderBy=modifiedTime+desc&q=name+%3D+%27a%27",
      ],
      [
        "drive_files_get",
        { fileId: "F" },
        "GET https://www.googleapis.com/drive/v3/files/F?fields=id%2Cname%2CmimeType%2CmodifiedTime%2Csize%2CwebViewLink%2Cparents",
      ],
      [
        "drive_folders_create",
        { name: "N", parentId: "F" },
        [
          "POST https://www.googleapis.com/drive/v3/files?fields=id%2Cname%2CmimeType%2Cparents%2CwebViewLink",
          { name: "N", mimeType: "application/vnd.google-apps.folder", parents: ["F"] },
        ],
      ],
      [
        "calendar_calendars_list",
        { maxResults: 5 },
        "GET https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=5",
      ],
      [
        "calendar_events_list",
        {
          timeMin: "2026-12-01T10:00:00Z",
          timeMax: "2026-12-01T11:00:00Z",
          query: "x",
          orderBy: "startTime",
          maxResults: 5,
        },
        "GET https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin=2026-12-01T10%3A00%3A00Z&timeMax=2026-12-01T11%3A00%3A00Z&orderBy=startTime&q=x&maxResults=5&singleEvents=true",
      ],
      [
        "calendar_event_get",
        { eventId: "E" },
        "GET https://www.googleapis.com/calendar/v3/calendars/primary/events/E",
      ],
      [
        "calendar_events_batch_get",
        { eventIds: ["E1", "E2"] },
        "GET https://www.googleapis.com/calendar/v3/calendars/primary/events/E1",
        "GET https://www.googleapis.com/calendar/v3/calendars/primary/events/E2",
      ],
      [
        "calendar_availability_get",
        {
          calendarIds: ["primary"],
          timeMin: "2026-12-01T10:00:00Z",
          timeMax: "2026-12-01T11:00:00Z",
          timeZone: "UTC",
        },
        [
          "POST https://www.googleapis.com/calendar/v3/freeBusy",
          {
            timeMin: "2026-12-01T10:00:00Z",
            timeMax: "2026-12-01T11:00:00Z",
            items: [{ id: "primary" }],
            timeZone: "UTC",
          },
        ],
      ],
      [
        "calendar_event_create",
        {
          summary: "M",
          start: { dateTime: "2026-12-01T10:00:00Z" },
          end: { dateTime: "2026-12-01T11:00:00Z" },
          attendeeEmails: ["a@e.example"],
          sendUpdates: "all",
          confirm: true,
        },
        [
          "POST https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=all",
          {
            summary: "M",
            start: { dateTime: "2026-12-01T10:00:00Z" },
            end: { dateTime: "2026-12-01T11:00:00Z" },
            attendees: [{ email: "a@e.example" }],
          },
        ],
      ],
      [
        "calendar_event_update",
        { eventId: "E", summary: "M", sendUpdates: "none", confirm: true },
        [
          "PATCH https://www.googleapis.com/calendar/v3/calendars/primary/events/E?sendUpdates=none",
          { summary: "M" },
        ],
      ],
      [
        "calendar_event_delete",
        { eventId: "E", sendUpdates: "all", confirm: true },
        "DELETE https://www.googleapis.com/calendar/v3/calendars/primary/events/E?sendUpdates=all",
      ],
      [
        "tasks_lists_list",
        { maxResults: 5 },
        "GET https://tasks.googleapis.com/tasks/v1/users/@me/lists?maxResults=5",
      ],
      [
        "tasks_lists_create",
        { title: "T" },
        ["POST https://tasks.googleapis.com/tasks/v1/users/@me/lists", { title: "T" }],
      ],
      [
        "tasks_lists_update",
        { tasklistId: "L", title: "T" },
        ["PATCH https://tasks.googleapis.com/tasks/v1/users/@me/lists/L", { title: "T" }],
      ],
      [
        "tasks_lists_delete",
        { tasklistId: "L", confirm: true },
        "DELETE https://tasks.googleapis.com/tasks/v1/users/@me/lists/L",
      ],
      [
        "contacts_search",
        { query: "ann", pageSize: 5 },
        "GET https://people.googleapis.com/v1/people:searchContacts?query=&readMask=names%2CemailAddresses%2CphoneNumbers%2Corganizations%2Cmetadata",
        "GET https://people.googleapis.com/v1/people:searchContacts?query=ann&readMask=names%2CemailAddresses%2CphoneNumbers%2Corganizations%2Cmetadata&pageSize=5",
      ],
      [
        "contacts_list",
        { pageSize: 5, sortOrder: "LAST_NAME_ASCENDING" },
        "GET https://people.googleapis.com/v1/people/me/connections?personFields=names%2CemailAddresses%2CphoneNumbers%2Corganizations%2Cmetadata&pageSize=5&requestSyncToken=true&sortOrder=LAST_NAME_ASCENDING",
      ],
      [
        "contacts_get",
        { resourceName: "people/c1" },
        "GET https://people.googleapis.com/v1/people/c1?personFields=names%2CemailAddresses%2CphoneNumbers%2Corganizations%2Cmetadata",
      ],
      [
        "meet_conferences_list",
        { meetingCode: "abc-mnop-xyz", startAfter: "2026-12-01T10:00:00Z", pageSize: 5 },
        "GET https://meet.googleapis.com/v2/conferenceRecords?pageSize=5&filter=space.meeting_code+%3D+%22abc-mnop-xyz%22+AND+start_time+%3E%3D+%222026-12-01T10%3A00%3A00Z%22",
      ],
      [
        "meet_conference_get",
        { conferenceRecord: "conferenceRecords/c1" },
        "GET https://meet.googleapis.com/v2/conferenceRecords/c1",
        "GET https://meet.googleapis.com/v2/conferenceRecords/c1/participants?pageSize=100",
        "GET https://meet.googleapis.com/v2/conferenceRecords/c1/recordings?pageSize=100",
        "GET https://meet.googleapis.com/v2/conferenceRecords/c1/transcripts?pageSize=100",
        "GET https://meet.googleapis.com/v2/conferenceRecords/c1/smartNotes?pageSize=100",
      ],
      [
        "meet_transcript_entries",
        { transcript: "conferenceRecords/c1/transcripts/t1" },
        "GET https://meet.googleapis.com/v2/conferenceRecords/c1/transcripts/t1/entries?pageSize=100",
        "GET https://meet.googleapis.com/v2/conferenceRecords/c1/participants?pageSize=100",
      ],
      [
        "tasks_list",
        { tasklistId: "L", maxResults: 5, showCompleted: true, dueMin: "2026-12-01T10:00:00Z" },
        "GET https://tasks.googleapis.com/tasks/v1/lists/L/tasks?showCompleted=true&dueMin=2026-12-01T10%3A00%3A00Z&maxResults=5",
      ],
      [
        "tasks_get",
        { tasklistId: "L", taskId: "T" },
        "GET https://tasks.googleapis.com/tasks/v1/lists/L/tasks/T",
      ],
      [
        "tasks_create",
        { tasklistId: "L", title: "T", notes: "N", due: "2026-12-01T10:00:00Z", parent: "P" },
        [
          "POST https://tasks.googleapis.com/tasks/v1/lists/L/tasks?parent=P",
          { notes: "N", due: "2026-12-01T10:00:00Z", title: "T" },
        ],
      ],
      [
        "tasks_update",
        { tasklistId: "L", taskId: "T", title: "T", clearDue: true },
        ["PATCH https://tasks.googleapis.com/tasks/v1/lists/L/tasks/T", { title: "T", due: null }],
      ],
      [
        "tasks_complete",
        { tasklistId: "L", taskId: "T" },
        ["PATCH https://tasks.googleapis.com/tasks/v1/lists/L/tasks/T", { status: "completed" }],
      ],
      [
        "tasks_uncomplete",
        { tasklistId: "L", taskId: "T" },
        ["PATCH https://tasks.googleapis.com/tasks/v1/lists/L/tasks/T", { status: "needsAction" }],
      ],
      [
        "tasks_move",
        { tasklistId: "L", taskId: "T", parent: "P" },
        "POST https://tasks.googleapis.com/tasks/v1/lists/L/tasks/T/move?parent=P",
      ],
      [
        "tasks_delete",
        { tasklistId: "L", taskId: "T", confirm: true },
        "GET https://tasks.googleapis.com/tasks/v1/lists/L/tasks/T",
        "DELETE https://tasks.googleapis.com/tasks/v1/lists/L/tasks/T",
      ],
      [
        "tasks_clear_completed",
        { tasklistId: "L", confirm: true },
        "POST https://tasks.googleapis.com/tasks/v1/lists/L/clear",
      ],
      [
        "slides_create",
        { title: "T" },
        ["POST https://slides.googleapis.com/v1/presentations", { title: "T" }],
      ],
      [
        "slides_get",
        { presentationId: "P" },
        "GET https://slides.googleapis.com/v1/presentations/P",
      ],
      [
        "slides_create_slide",
        { presentationId: "P", objectId: "slide_1", predefinedLayout: "BLANK" },
        [
          "POST https://slides.googleapis.com/v1/presentations/P:batchUpdate",
          {
            requests: [
              {
                createSlide: {
                  slideLayoutReference: { predefinedLayout: "BLANK" },
                  objectId: "slide_1",
                },
              },
            ],
          },
        ],
      ],
      [
        "slides_delete_slide",
        { presentationId: "P", pageObjectId: "slide_1", confirm: true },
        [
          "POST https://slides.googleapis.com/v1/presentations/P:batchUpdate",
          { requests: [{ deleteObject: { objectId: "slide_1" } }] },
        ],
      ],
      [
        "slides_add_text_box",
        {
          presentationId: "P",
          pageObjectId: "slide_1",
          text: "Hi",
          objectId: "box_1",
          x: 10,
          y: 20,
        },
        [
          "POST https://slides.googleapis.com/v1/presentations/P:batchUpdate",
          {
            requests: [
              {
                createShape: {
                  objectId: "box_1",
                  shapeType: "TEXT_BOX",
                  elementProperties: {
                    pageObjectId: "slide_1",
                    size: {
                      width: { magnitude: 576, unit: "PT" },
                      height: { magnitude: 120, unit: "PT" },
                    },
                    transform: { scaleX: 1, scaleY: 1, translateX: 10, translateY: 20, unit: "PT" },
                  },
                },
              },
              { insertText: { objectId: "box_1", insertionIndex: 0, text: "Hi" } },
            ],
          },
        ],
      ],
      [
        "slides_replace_all_text",
        { presentationId: "P", text: "a", replaceText: "b", confirm: true },
        [
          "POST https://slides.googleapis.com/v1/presentations/P:batchUpdate",
          {
            requests: [
              {
                replaceAllText: { containsText: { text: "a", matchCase: false }, replaceText: "b" },
              },
            ],
          },
        ],
      ],
      [
        "slides_batch_update",
        { presentationId: "P", requests: [{ deleteObject: { objectId: "o" } }], confirm: true },
        [
          "POST https://slides.googleapis.com/v1/presentations/P:batchUpdate",
          { requests: [{ deleteObject: { objectId: "o" } }] },
        ],
      ],
    ],
  },
];

const inOrder = (requests: Array<[request: string, body: unknown]>) =>
  requests.sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));

/** Ignores the line breaks and indents in a GraphQL query. */
const plain = (body: unknown) => {
  const query = (body as { query?: unknown } | undefined)?.query;
  return typeof query === "string"
    ? { ...(body as object), query: query.replace(/\s+/g, " ").trim() }
    : body;
};

describe("every connector tool sends the expected request", () => {
  it.each(CONNECTORS)("$name", ({ connector, env, authorization, replies, calls }) => {
    const { sent, headers, answers, tools } = run(
      connector,
      calls.map(([tool, args]) => [`${connector}.${tool}`, args]),
      { env, replies },
    );
    expect(
      inOrder(sent.map(({ method, url, body }: Sent) => [`${method} ${url}`, plain(body)])),
    ).toEqual(
      inOrder(
        calls.flatMap(([, , ...requests]) =>
          requests.map((request): [string, unknown] =>
            typeof request === "string" ? [request, undefined] : request,
          ),
        ),
      ),
    );
    expect(answers).toHaveLength(calls.length);
    expect(answers.filter((answer) => answer.isError)).toEqual([]);
    if (authorization) {
      expect(new Set(headers.map((header) => header.authorization))).toEqual(
        new Set([authorization]),
      );
    }
    // A new tool needs a call above.
    const called = calls.map(([tool]) => `${connector}.${tool}`);
    expect(tools.filter((tool) => !called.includes(tool) && !KNOWN_WRONG.includes(tool))).toEqual(
      [],
    );
  });
});

// Each of these fails today. When you fix one, change `it.fails` to `it`.
describe("known wrong requests", () => {
  it.fails("Linear: a personal API key goes without Bearer, or Linear answers 400", () => {
    const { headers } = run("linear", [["linear.health", {}]], {
      env: { LINEAR_API_KEY: "synthetic" },
    });
    expect(headers[0].authorization).toBe("synthetic");
  });

  it.fails("Linear: a project's state is text, so asking for its name answers 400", () => {
    const { sent } = run("linear", [["linear.list_projects", {}]], {
      env: { LINEAR_API_KEY: "synthetic" },
    });
    expect((sent[0].body as { query: string }).query).not.toMatch(/state\s*\{/);
  });

  it.fails("Google Chat: a thread key is ignored unless the reply option is set", () => {
    const { sent } = run(
      "google-workspace",
      [
        [
          "google-workspace.chat_messages_create",
          { spaceName: "spaces/A", text: "Hi", threadKey: "K" },
        ],
      ],
      { env: { GOOGLE_ACCESS_TOKEN: "synthetic" } },
    );
    expect(new URL(sent[0].url).searchParams.get("messageReplyOption")).toMatch(/^REPLY_MESSAGE_/);
  });

  it.fails("Discord: listing members without a limit returns 100, not Discord's one", () => {
    const { sent } = run("discord", [["discord.list_members", {}]], {
      env: { DISCORD_BOT_TOKEN: "synthetic", DISCORD_GUILD_ID: "9" },
    });
    expect(new URL(sent[0].url).searchParams.get("limit")).toBe("100");
  });
});
