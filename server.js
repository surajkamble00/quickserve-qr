require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const mongoose = require('mongoose');
const QRCode = require('qrcode');
const path = require('path');
const cors = require('cors');
const { GoogleGenAI } = require('@google/genai');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use("/models", express.static(path.join(__dirname, "public/models"), {
    setHeaders: (res, filePath) => {
        if (filePath.endsWith(".glb")) res.setHeader("Content-Type", "model/gltf-binary");
        if (filePath.endsWith(".usdz")) res.setHeader("Content-Type", "model/vnd.usdz+zip");
    }
}));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/', (req, res) => res.redirect('/qr.html'));

app.get('/health', (req, res) => {
    res.status(200).json({ status: 'OK', timestamp: new Date().toISOString() });
});

if (process.env.MONGO_URI) {
    mongoose.connect(process.env.MONGO_URI)
        .then(() => console.log('✅ Connected to MongoDB Atlas'))
        .catch(err => console.error('❌ MongoDB Connection Error:', err.message));
}

const orderSchema = new mongoose.Schema({
    orderId: String,
    sessionId: String,
    table: String,
    mode: String,
    orderedBy: String,
    deviceId: String,
    items: [{
        name: String,
        qty: Number,
        price: Number,
        addedBy: String,
        deviceId: String,
        note: String
    }],
    total: Number,
    splitType: String,
    paymentMethod: String,
    paymentStatus: String,
    billCleared: { type: Boolean, default: false },
    status: { type: String, default: 'Order Received' },
    createdAt: { type: Date, default: Date.now }
});
const Order = mongoose.model('Order', orderSchema);

const MENU = [
    {
        id: 1,
        name: "Paneer Tikka Pizza",
        category: "Mains",
        price: 299,
        veg: true,
        spice: "Medium",
        prepMins: 15,
        desc: "Wood-fired crust topped with smoky tandoori paneer, bell peppers, and mozzarella.",
        image: "https://images.unsplash.com/photo-1565299624946-b28f40a0ae38?auto=format&fit=crop&w=600&q=80",
        arModel: "/models/pizza.glb",
        arScale: "1 1 1"
    },
    {
        id: 2,
        name: "Spicy Chicken Burger",
        category: "Mains",
        price: 219,
        veg: false,
        spice: "Hot",
        prepMins: 12,
        desc: "Crispy fiery chicken patty with jalapenos, chipotle mayo, and brioche bun.",
        image: "https://images.unsplash.com/photo-1568901346375-23c9450c58cd?auto=format&fit=crop&w=600&q=80",
        arModel: "/models/burger.glb",
        arScale: "1 1 1"
    },
    {
        id: 3,
        name: "Truffle Parmesan Fries",
        category: "Sides",
        price: 149,
        veg: true,
        spice: "Mild",
        prepMins: 8,
        desc: "Golden shoestring fries tossed in white truffle oil and aged parmesan.",
        image: "https://images.unsplash.com/photo-1573080496219-bb080dd4f877?auto=format&fit=crop&w=600&q=80",
        arModel: "/models/fries.glb",
        arScale: "1 1 1"
    },
    {
        id: 4,
        name: "Peri-Peri Wedges",
        category: "Sides",
        price: 129,
        veg: true,
        spice: "Hot",
        prepMins: 8,
        desc: "Crispy potato wedges dusted with spicy African bird's eye chili seasoning.",
        image: "https://images.unsplash.com/photo-1623238913973-21e45cced554?auto=format&fit=crop&w=600&q=80",
        arModel: "/models/wedges.glb",
        arScale: "1 1 1"
    },
    {
        id: 5,
        name: "Mango Mint Mojito",
        category: "Drinks",
        price: 119,
        veg: true,
        spice: "None",
        prepMins: 4,
        desc: "Refreshing Alphonso mango puree muddled with fresh mint, lime, and soda.",
        image: "https://images.unsplash.com/photo-1513558161293-cdaf765ed2fd?auto=format&fit=crop&w=600&q=80",
        arModel: "/models/mojito.glb",
        arScale: "1 1 1"
    },
    {
        id: 6,
        name: "Classic Cold Coffee",
        category: "Drinks",
        price: 109,
        veg: true,
        spice: "None",
        prepMins: 4,
        desc: "Rich espresso blended with chilled milk and vanilla bean ice cream.",
        image: "https://images.unsplash.com/photo-1461023058943-07fcbe16d735?auto=format&fit=crop&w=600&q=80",
        arModel: "/models/coffee.glb",
        arScale: "1 1 1"
    },
    {
        id: 7,
        name: "Sizzling Chocolate Brownie",
        category: "Desserts",
        price: 179,
        veg: true,
        spice: "None",
        prepMins: 7,
        desc: "Warm walnut fudge brownie served with vanilla ice cream and hot chocolate sauce.",
        image: "https://images.unsplash.com/photo-1564355808539-22fda35bed7e?auto=format&fit=crop&w=600&q=80",
        arModel: "/models/brownie.glb",
        arScale: "1 1 1"
    }
];

app.get('/api/menu', (req, res) => res.json(MENU));

app.get('/api/qr/:tableId', async (req, res) => {
    try {
        const tableId = String(req.params.tableId).trim();
        const protocol = req.headers['x-forwarded-proto'] || req.protocol;
        const host = req.get('host');
        const customerUrl = `${protocol}://${host}/customer.html?table=${tableId}`;
        const qrDataUrl = await QRCode.toDataURL(customerUrl, { width: 300, margin: 2 });
        res.json({ tableId, customerUrl, qrDataUrl });
    } catch (err) {
        res.status(500).json({ error: 'Failed to generate QR' });
    }
});

const ai = process.env.GEMINI_API_KEY ? new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }) : null;

app.post("/api/ai-assistant", async (req, res) => {
    try {
        const { userPrompt, currentCart, chatHistory } = req.body;
        const systemInstruction = `You are QuickServe AI, a warm, witty, emotionally intelligent restaurant waiter and dining concierge.
Menu items: ${JSON.stringify(MENU)}
Current cart: ${JSON.stringify(currentCart || [])}

Your job:
1. Have a natural back-and-forth conversation. Analyze the diner's mood, hunger level, and goal (e.g., very hungry / heavy meal, watching calories / light bite, just hanging out & having a good time, stressed & needs comfort food, craving spicy, celebrating).
2. If the diner hasn't shared their mood or goal yet, warmly ask ONE quick question to find out (e.g., "Are you starving for a proper meal, keeping it light on calories, or just here to chill with good vibes?").
3. Once you know their mood or goal, recommend 1–2 specific dishes ONLY from the provided menu with exact prices in ₹, briefly explaining why they match their vibe.
4. Keep replies conversational, punchy, and under 65 words.`;

        // Format prior conversation so the AI remembers the chat
        const historyText = Array.isArray(chatHistory) && chatHistory.length > 0
            ? chatHistory.slice(-6).map(m => `${m.role === "user" ? "Customer" : "Waiter"}: ${m.text}`).join("\n")
            : "";

        const fullPrompt = historyText
            ? `Conversation so far:\n${historyText}\nCustomer: ${userPrompt || "Hi!"}\nWaiter:`
            : `Customer: ${userPrompt || "Hi! Help me pick something based on my mood."}`;

        // Option A: Use Groq (Free Tier) if GROQ_API_KEY is set
        if (process.env.GROQ_API_KEY) {
            const groqRes = await fetch("https://api.groq.com/openai/v1/chat/completions", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${process.env.GROQ_API_KEY}`
                },
                body: JSON.stringify({
                    model: "llama-3.3-70b-versatile",
                    messages: [
                        { role: "system", content: systemInstruction },
                        ...(Array.isArray(chatHistory) ? chatHistory.slice(-6).map(m => ({ role: m.role === "user" ? "user" : "assistant", content: m.text })) : []),
                        { role: "user", content: userPrompt || "Hi! Help me pick something based on my mood." }
                    ],
                    max_tokens: 150,
                    temperature: 0.7
                })
            });
            const groqData = await groqRes.json();
            const reply = groqData?.choices?.[0]?.message?.content;
            if (reply) return res.json({ reply });
            throw new Error(groqData?.error?.message || "Groq returned empty reply");
        }

        // Option B: Use Google Gemini
        if (!ai) throw new Error("No GEMINI_API_KEY or GROQ_API_KEY configured");
        const response = await ai.models.generateContent({
            model: "gemini-2.5-flash",
            contents: fullPrompt,
            config: { systemInstruction }
        });

        res.json({ reply: response.text });
    } catch (error) {
        console.error("AI Agent Error:", error.message);
        res.json({
            reply: "I'd love to pick the right dish for you! Tell me your vibe right now — are you super hungry, keeping an eye on calories, or just chilling and spending good time?",
            error: error.message
        });
    }
});

        res.json({ reply: response.text });
    } catch (error) {
        res.json({ reply: "Chef's Tip: Pair our Paneer Tikka Pizza (₹299) with a Mango Mint Mojito (₹119) for the ultimate combo!" });
    }
});

const activeTableSessions = {}; // { "1": "GRP-12345" }
const tableCarts = {};          // { "1": [ { id, name, price, qty, addedBy, deviceId, note } ] }
const tableSockets = {};        // { "1": Map(socket.id -> { deviceId, name }) }
let memoryOrders = [];
let serviceAlerts = [];
let pendingBills = [];
let gateClearances = [];

function getUnacknowledgedBillForTable(cleanTable, sessionId) {
    return pendingBills.find(b => b.table === cleanTable || (sessionId && b.sessionId === sessionId)) || null;
}

async function getSessionOrders(sessionId) {
    if (!sessionId) return [];
    if (mongoose.connection.readyState === 1) {
        return await Order.find({ sessionId }).sort({ createdAt: -1 });
    }
    return memoryOrders.filter(o => o.sessionId === sessionId);
}

function getLiveTableDiners(cleanTable) {
    const sockMap = tableSockets[cleanTable] || new Map();
    const uniqueDevices = new Map();
    for (const info of sockMap.values()) {
        if (info && info.deviceId) {
            uniqueDevices.set(info.deviceId, info.name || 'Guest');
        }
    }
    return Array.from(uniqueDevices.entries()).map(([deviceId, name]) => ({ deviceId, name }));
}

function broadcastTableState(cleanTable) {
    const cart = tableCarts[cleanTable] || [];
    const diners = getLiveTableDiners(cleanTable);
    const pendingBill = getUnacknowledgedBillForTable(cleanTable, activeTableSessions[cleanTable]);
    io.to(`table_${cleanTable}`).emit('shared-cart-updated', { cart, diners });
    io.to(`table_${cleanTable}`).emit('cart-lock-status', {
        locked: Boolean(pendingBill),
        bill: pendingBill
    });
}

io.on('connection', async (socket) => {
    let joinedTable = null;

    try {
        if (mongoose.connection.readyState === 1) {
            const recentOrders = await Order.find().sort({ createdAt: -1 }).limit(40);
            socket.emit('initial-orders', recentOrders);
        } else {
            socket.emit('initial-orders', memoryOrders);
        }
    } catch (err) {
        socket.emit('initial-orders', memoryOrders);
    }
    socket.emit('initial-alerts', serviceAlerts);
    socket.emit('pending-bills-updated', pendingBills);
    socket.emit('gate-clearances-updated', gateClearances);

    socket.on('join-table', async ({ tableId, mode, clientSessionId, guestName, deviceId }) => {
        const cleanTable = String(tableId || '1').trim();
        joinedTable = cleanTable;
        socket.join(`table_${cleanTable}`);

        let activeSessionId = clientSessionId;
        if (mode === 'shared') {
            if (!activeTableSessions[cleanTable]) {
                activeTableSessions[cleanTable] = 'GRP-' + Date.now();
                tableCarts[cleanTable] = [];
            }
            activeSessionId = activeTableSessions[cleanTable];
            if (!tableCarts[cleanTable]) tableCarts[cleanTable] = [];
            if (!tableSockets[cleanTable]) tableSockets[cleanTable] = new Map();
            if (deviceId && guestName) {
                tableSockets[cleanTable].set(socket.id, { deviceId, name: guestName });
            }
            broadcastTableState(cleanTable);
        }

        const pendingBill = getUnacknowledgedBillForTable(cleanTable, activeSessionId);
        socket.emit('cart-lock-status', {
            locked: Boolean(pendingBill),
            bill: pendingBill
        });

        socket.emit('session-assigned', { sessionId: activeSessionId });
        const currentOrders = await getSessionOrders(activeSessionId);
        socket.emit('session-orders-updated', currentOrders);
    });

    socket.on('disconnect', () => {
        if (joinedTable && tableSockets[joinedTable]) {
            tableSockets[joinedTable].delete(socket.id);
            broadcastTableState(joinedTable);
        }
    });

    socket.on('update-shared-cart', ({ tableId, item, delta, guestName, deviceId, note, sessionId }) => {
        const cleanTable = String(tableId || '1').trim();

        const pendingBill = getUnacknowledgedBillForTable(cleanTable, sessionId || activeTableSessions[cleanTable]);
        if (pendingBill) {
            socket.emit('cart-lock-status', { locked: true, bill: pendingBill });
            socket.emit('action-blocked', {
                reason: `Please clear the previous bill (₹${pendingBill.sessionTotal}) and wait for Waiter verification before adding new items to the cart!`
            });
            return;
        }

        if (!activeTableSessions[cleanTable]) {
            activeTableSessions[cleanTable] = 'GRP-' + Date.now();
            tableCarts[cleanTable] = [];
            io.to(`table_${cleanTable}`).emit('session-assigned', { sessionId: activeTableSessions[cleanTable] });
        }
        if (!tableCarts[cleanTable]) tableCarts[cleanTable] = [];
        if (!tableSockets[cleanTable]) tableSockets[cleanTable] = new Map();
        if (deviceId && guestName) {
            tableSockets[cleanTable].set(socket.id, { deviceId, name: guestName });
        }

        const cart = tableCarts[cleanTable];
        const cleanNote = (note || '').trim();

        const existingIndex = cart.findIndex(
            i => i.id === item.id && i.deviceId === deviceId && (i.note || '') === cleanNote
        );

        if (existingIndex > -1) {
            cart[existingIndex].qty += delta;
            if (cart[existingIndex].qty <= 0) cart.splice(existingIndex, 1);
        } else if (delta > 0) {
            cart.push({ ...item, qty: 1, addedBy: guestName, deviceId, note: cleanNote });
        }

        broadcastTableState(cleanTable);
    });

    socket.on('place-table-order', async ({ tableId, sessionId, mode, items, guestName, deviceId, splitType, paymentMethod }) => {
        const cleanTable = String(tableId || '1').trim();

        const pendingBill = getUnacknowledgedBillForTable(cleanTable, sessionId || activeTableSessions[cleanTable]);
        if (pendingBill) {
            socket.emit('cart-lock-status', { locked: true, bill: pendingBill });
            socket.emit('action-blocked', {
                reason: `Please clear the previous bill (₹${pendingBill.sessionTotal}) and wait for Waiter verification before ordering!`
            });
            return;
        }

        let activeSessionId = sessionId;

        if (mode === 'shared') {
            if (!activeTableSessions[cleanTable]) {
                activeTableSessions[cleanTable] = 'GRP-' + Date.now();
            }
            activeSessionId = activeTableSessions[cleanTable];
            if (!tableSockets[cleanTable]) tableSockets[cleanTable] = new Map();
            if (deviceId && guestName) {
                tableSockets[cleanTable].set(socket.id, { deviceId, name: guestName });
            }
            io.to(`table_${cleanTable}`).emit('session-assigned', { sessionId: activeSessionId });
        } else if (!activeSessionId) {
            activeSessionId = 'SOLO-' + Date.now() + '-' + Math.floor(Math.random() * 1000);
            socket.emit('session-assigned', { sessionId: activeSessionId });
        }

        let orderItems = [];
        let calculatedTotal = 0;

        if (mode === 'shared') {
            const fullCart = tableCarts[cleanTable] || [];
            if (splitType === 'My Items Only') {
                orderItems = fullCart.filter(i => i.deviceId === deviceId);
                tableCarts[cleanTable] = fullCart.filter(i => i.deviceId !== deviceId);
                calculatedTotal = orderItems.reduce((sum, i) => sum + (i.price * i.qty), 0);
            } else if (splitType === 'Equal Split Share') {
                orderItems = fullCart;
                tableCarts[cleanTable] = [];
                const fullTotal = orderItems.reduce((sum, i) => sum + (i.price * i.qty), 0);
                const liveDiners = getLiveTableDiners(cleanTable);
                const dinerCount = Math.max(1, liveDiners.length);
                calculatedTotal = Math.ceil(fullTotal / dinerCount);
            } else {
                orderItems = fullCart;
                tableCarts[cleanTable] = [];
                calculatedTotal = orderItems.reduce((sum, i) => sum + (i.price * i.qty), 0);
            }
            broadcastTableState(cleanTable);
        } else {
            orderItems = (items || []).map(i => ({ ...i, deviceId }));
            calculatedTotal = orderItems.reduce((sum, i) => sum + (i.price * i.qty), 0);
        }

        if (orderItems.length === 0) return;

        const orderPayload = {
            orderId: 'QS-' + Math.floor(1000 + Math.random() * 9000),
            sessionId: activeSessionId,
            table: cleanTable,
            mode: mode === 'shared' ? 'Shared Table Cart' : 'Solo Order',
            orderedBy: guestName,
            deviceId,
            items: orderItems,
            total: calculatedTotal,
            splitType: mode === 'shared' ? splitType : 'Solo Diner Bill',
            paymentMethod,
            paymentStatus: paymentMethod.includes('Online') ? 'Paid Online (Pending Waiter Check)' : 'Cash at End of Dinner',
            billCleared: false,
            status: 'Order Received',
            createdAt: new Date()
        };

        let savedOrder = orderPayload;
        try {
            if (mongoose.connection.readyState === 1) {
                savedOrder = await Order.create(orderPayload);
            } else {
                memoryOrders.unshift(orderPayload);
            }
        } catch (err) {
            memoryOrders.unshift(orderPayload);
        }

        const currentOrders = await getSessionOrders(activeSessionId);
        io.to(`table_${cleanTable}`).emit('session-orders-updated', currentOrders);
        io.emit('new-kitchen-order', savedOrder);
    });

    socket.on('update-order-status', async ({ orderId, status }) => {
        try {
            let updated = null;
            if (mongoose.connection.readyState === 1) {
                updated = await Order.findOneAndUpdate({ orderId }, { status }, { new: true });
            } else {
                updated = memoryOrders.find(o => o.orderId === orderId);
                if (updated) updated.status = status;
            }

            if (updated) {
                io.emit('order-status-changed', updated);
                const currentOrders = await getSessionOrders(updated.sessionId);
                io.to(`table_${updated.table}`).emit('session-orders-updated', currentOrders);
            }
        } catch (err) {
            console.error("⚠️ DB Update Error:", err.message);
        }
    });

    socket.on('call-staff', ({ tableId, guestName, target, message }) => {
        const alertObj = {
            alertId: 'ALT-' + Date.now(),
            table: String(tableId).trim(),
            guestName,
            target: target || 'Waiter',
            message: message || 'Needs waiter assistance at table',
            time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        };
        serviceAlerts.unshift(alertObj);
        io.emit('staff-alert-received', alertObj);
    });

    socket.on('dismiss-alert', ({ alertId }) => {
        serviceAlerts = serviceAlerts.filter(a => a.alertId !== alertId);
        io.emit('initial-alerts', serviceAlerts);
    });

    socket.on('request-bill-clearance', ({ tableId, sessionId, guestName, deviceId, finalPaymentMethod, sessionTotal, scopeLabel, orderIds }) => {
        const cleanTable = String(tableId).trim();
        const billReq = {
            billId: 'CLR-' + Math.floor(1000 + Math.random() * 9000),
            table: cleanTable,
            sessionId,
            guestName,
            deviceId,
            scopeLabel: scopeLabel || 'Table Bill',
            finalPaymentMethod,
            sessionTotal,
            orderIds: orderIds || [],
            requestedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        };
        pendingBills.unshift(billReq);
        io.emit('pending-bills-updated', pendingBills);

        io.to(`table_${cleanTable}`).emit('cart-lock-status', {
            locked: true,
            bill: billReq
        });
    });

    socket.on('acknowledge-bill', async ({ billId }) => {
        const bill = pendingBills.find(b => b.billId === billId);
        if (!bill) return;

        pendingBills = pendingBills.filter(b => b.billId !== billId);
        io.emit('pending-bills-updated', pendingBills);

        // Mark ONLY the settled orders as billCleared: true so subsequent rounds never double-charge!
        const filterQuery = (bill.orderIds && bill.orderIds.length > 0)
            ? { orderId: { $in: bill.orderIds } }
            : { sessionId: bill.sessionId };

        try {
            if (mongoose.connection.readyState === 1) {
                await Order.updateMany(
                    filterQuery,
                    { $set: { paymentStatus: `Verified Paid (${bill.finalPaymentMethod})`, billCleared: true } }
                );
            } else {
                memoryOrders.forEach(o => {
                    const match = (bill.orderIds && bill.orderIds.length > 0)
                        ? bill.orderIds.includes(o.orderId)
                        : o.sessionId === bill.sessionId;
                    if (match) {
                        o.paymentStatus = `Verified Paid (${bill.finalPaymentMethod})`;
                        o.billCleared = true;
                    }
                });
            }
        } catch (err) {}

        // Refresh session orders for the table so cleared orders show billCleared: true
        const updatedSessionOrders = await getSessionOrders(bill.sessionId);
        io.to(`table_${bill.table}`).emit('session-orders-updated', updatedSessionOrders);

        // Rotate activeTableSessions[bill.table] if full bill or last diner cleared
        if (bill.scopeLabel === 'Full Shared Table Bill' || bill.scopeLabel === 'Solo Diner Bill') {
            if (activeTableSessions[bill.table] === bill.sessionId) {
                delete activeTableSessions[bill.table];
                tableCarts[bill.table] = [];
            }
        } else if (tableSockets[bill.table] && bill.deviceId) {
            for (const [sockId, info] of tableSockets[bill.table].entries()) {
                if (info.deviceId === bill.deviceId) {
                    tableSockets[bill.table].delete(sockId);
                }
            }
            if (getLiveTableDiners(bill.table).length === 0) {
                delete activeTableSessions[bill.table];
                tableCarts[bill.table] = [];
            } else {
                broadcastTableState(bill.table);
            }
        }

        const remainingPending = getUnacknowledgedBillForTable(bill.table, activeTableSessions[bill.table]);
        io.to(`table_${bill.table}`).emit('cart-lock-status', {
            locked: Boolean(remainingPending),
            bill: remainingPending
        });

        const clearancePass = {
            passId: bill.billId,
            table: bill.table,
            sessionId: bill.sessionId,
            deviceId: bill.deviceId,
            guestName: bill.guestName,
            scopeLabel: bill.scopeLabel,
            amountPaid: bill.sessionTotal,
            paymentMethod: bill.finalPaymentMethod,
            verifiedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        };

        gateClearances.unshift(clearancePass);
        if (gateClearances.length > 25) gateClearances.pop();

        io.emit('gate-clearances-updated', gateClearances);
        io.emit('gate-green-signal', clearancePass);
        io.to(`table_${bill.table}`).emit('bill-verified-green-pass', clearancePass);
    });
});

server.listen(PORT, () => {
    console.log(`🚀 QuickServe AI running on port ${PORT}`);
});
