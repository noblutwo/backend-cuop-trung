import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import type { ServerWebSocket } from "bun";

// Auth functions
const JWT_SECRET = "your-secret-key"; // In production, use environment variable

function signToken(payload: any) {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: "24h" });
}

function verifyToken(token: string) {
  return jwt.verify(token, JWT_SECRET);
}

async function hashPassword(password: string) {
  return await bcrypt.hash(password, 10);
}

async function comparePassword(password: string, hashedPassword: string) {
  return await bcrypt.compare(password, hashedPassword);
}

// In-memory data storage (simple game without DB)
let users: any[] = [];
let eggs: any[] = [];
let nextUserId = 1;
let nextEggId = 1;

// Create 10000 eggs on startup
for (let i = 0; i < 10000; i++) {
  eggs.push({
    id: nextEggId++,
    title: `Egg ${i + 1}`,
    status: "AVAILABLE",
    takenBy: null,
    createdAt: new Date().toISOString(),
  });
}

// Connected WebSocket clients
const connectedClients = new Set<ServerWebSocket<unknown>>();

// Broadcast helper
function broadcastAll(msg: any) {
  const data = JSON.stringify(msg);
  connectedClients.forEach((ws) => {
    if (ws.readyState === 1) {  // 1 = OPEN for Bun WebSocket
      ws.send(data);
    }
  });
}

// Simple JSON parser for body
async function parseBody(request: Request): Promise<any> {
  const contentType = request.headers.get("Content-Type") || "";
  if (contentType.includes("application/json")) {
    return await request.json();
  }
  return {};
}

// Get user from token
function getUserFromToken(authHeader: string | null): any {
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return null;
  }
  try {
    const token = authHeader.slice(7);
    return verifyToken(token);
  } catch (e) {
    return null;
  }
}

// Routes handlers
async function handleRequest(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  // CORS headers
  const corsHeaders = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
  };

  if (method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: corsHeaders,
    });
  }

  const responseHeaders = {
    ...corsHeaders,
    "Content-Type": "application/json",
  };

  try {
    // Health check
    if (method === "GET" && path === "/") {
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: responseHeaders,
      });
    }

    // Auth register
    if (method === "POST" && path === "/auth/register") {
      const body = await parseBody(request);
      const { email, password, name } = body;
      if (!email || !password || !name) {
        return new Response(JSON.stringify({ error: "Missing fields" }), {
          status: 400,
          headers: responseHeaders,
        });
      }
      const exist = users.find(u => u.email === email);
      if (exist) {
        return new Response(JSON.stringify({ error: "Email already exists" }), {
          status: 400,
          headers: responseHeaders,
        });
      }
      const hashed = await hashPassword(password);
      const user = {
        id: nextUserId++,
        email,
        password: hashed,
        name,
      };
      users.push(user);
      const token = signToken({ id: user.id, email: user.email });
      return new Response(JSON.stringify({ token, user: { id: user.id, email: user.email, name: user.name } }), {
        status: 201,
        headers: responseHeaders,
      });
    }

    // Auth login
    if (method === "POST" && path === "/auth/login") {
      const body = await parseBody(request);
      const { email, password } = body;
      if (!email || !password) {
        return new Response(JSON.stringify({ error: "Missing fields" }), {
          status: 400,
          headers: responseHeaders,
        });
      }
      const user = users.find(u => u.email === email);
      if (!user) {
        return new Response(JSON.stringify({ error: "Invalid credentials" }), {
          status: 401,
          headers: responseHeaders,
        });
      }
      const ok = await comparePassword(password, user.password);
      if (!ok) {
        return new Response(JSON.stringify({ error: "Invalid credentials" }), {
          status: 401,
          headers: responseHeaders,
        });
      }
      const token = signToken({ id: user.id, email: user.email });
      return new Response(JSON.stringify({ token, user: { id: user.id, email: user.email, name: user.name } }), {
        status: 200,
        headers: responseHeaders,
      });
    }

    // Get available eggs only (disappear when taken)
    if (method === "GET" && path === "/eggs") {
      const availableEggs = eggs.filter(egg => egg.status === "AVAILABLE");
      return new Response(JSON.stringify({ eggs: availableEggs }), {
        status: 200,
        headers: responseHeaders,
      });
    }

    // Create egg
    if (method === "POST" && path === "/eggs") {
      const body = await parseBody(request);
      const { title } = body;
      const egg = {
        id: nextEggId++,
        title: title || "New egg",
        status: "AVAILABLE",
        takenBy: null,
        createdAt: new Date().toISOString(),
      };
      eggs.push(egg);
      broadcastAll({ type: "egg_created", egg });
      return new Response(JSON.stringify({ egg }), {
        status: 201,
        headers: responseHeaders,
      });
    }

    // Grab egg
    if (method === "POST" && path.startsWith("/eggs/") && path.endsWith("/grab")) {
      const id = path.split("/")[2];
      const authHeader = request.headers.get("Authorization");
      const user = getUserFromToken(authHeader);
      if (!user) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), {
          status: 401,
          headers: responseHeaders,
        });
      }
      const eggId = parseInt(id);
      const eggIndex = eggs.findIndex(e => e.id === eggId);
      if (eggIndex === -1) {
        return new Response(JSON.stringify({ error: "Egg not found" }), {
          status: 404,
          headers: responseHeaders,
        });
      }
      const egg = eggs[eggIndex];
      if (egg.status !== "AVAILABLE") {
        return new Response(JSON.stringify({ error: "Egg already taken" }), {
          status: 400,
          headers: responseHeaders,
        });
      }
      egg.status = "TAKEN";
      egg.takenBy = user.id;
      eggs[eggIndex] = egg;
      broadcastAll({ type: "egg_grabbed", egg: { id: egg.id, takenBy: egg.takenBy, status: egg.status } });
      return new Response(JSON.stringify({ success: true, egg: { id: egg.id, takenBy: egg.takenBy, status: egg.status } }), {
        status: 200,
        headers: responseHeaders,
      });
    }

    // Not found
    return new Response(JSON.stringify({ error: "Not found" }), {
      status: 404,
      headers: responseHeaders,
    });
  } catch (error) {
    console.error("Request error:", error);
    return new Response(JSON.stringify({ error: "Internal server error" }), {
      status: 500,
      headers: responseHeaders,
    });
  }
}

// Start Bun server with HTTP and WebSocket
const port = Number(process.env.PORT || 3000);

const server = Bun.serve({
  port,
  fetch: handleRequest,
  websocket: {
    open(ws) {
      connectedClients.add(ws);
      console.log("WebSocket connected");
    },
    message(ws, message) {
      // Handle WS messages if needed
      console.log("WS message:", message);
    },
    close(ws) {
      connectedClients.delete(ws);
      console.log("WebSocket closed");
    },
  },
});

console.log(`Server listening on ${port}`);
console.log(`WebSocket server ready`);
