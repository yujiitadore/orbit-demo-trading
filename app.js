const assets = [
  { symbol: "EUR / USD", description: "Euro / US Dollar", icon: "€", providerSymbol: "frxEURUSD", price: 1.08472, precision: 5, volatility: 0.00012 },
  { symbol: "GBP / USD", description: "British Pound / US Dollar", icon: "£", providerSymbol: "frxGBPUSD", price: 1.27184, precision: 5, volatility: 0.00016 },
  { symbol: "USD / JPY", description: "US Dollar / Japanese Yen", icon: "¥", providerSymbol: "frxUSDJPY", price: 161.15, precision: 3, volatility: 0.02 },
  { symbol: "Gold", description: "Gold · USD/oz", icon: "Au", providerSymbol: "frxXAUUSD", price: 3753.2, precision: 2, volatility: 0.9 },
  { symbol: "Silver", description: "Silver · USD/oz", icon: "Ag", providerSymbol: "frxXAGUSD", price: 44.35, precision: 2, volatility: 0.05 },
  { symbol: "Crude Oil", description: "WTI Crude Oil · USD/barrel", icon: "Oil", providerSymbol: "frxWTIUSD", price: 77.15, precision: 2, volatility: 0.08 },
  { symbol: "BTC / USD", description: "Bitcoin / US Dollar", icon: "₿", providerSymbol: "cryBTCUSD", price: 67482.16, precision: 2, volatility: 42 },
  { symbol: "ETH / USD", description: "Ethereum / US Dollar", icon: "Ξ", providerSymbol: "cryETHUSD", price: 1452.6, precision: 2, volatility: 1.4 },
  { symbol: "S&P 500", description: "US large-cap index", icon: "S&P", providerSymbol: "OTC_SPCX", price: 7046.57, precision: 2, volatility: 1.2 },
  { symbol: "Nasdaq 100", description: "US tech index", icon: "NDX", providerSymbol: "OTC_NDX100", price: 25980.12, precision: 2, volatility: 4 },
  { symbol: "Volatility 10", description: "Derived index", icon: "V", providerSymbol: "R_10", price: 1245.82, precision: 2, volatility: 1.6 },
];
const chartCanvas = document.querySelector("#price-chart");
const chartContext = chartCanvas.getContext("2d");
const chartWrap = document.querySelector(".chart-wrap");
const assetPicker = document.querySelector("#asset-picker");
const assetMenu = document.querySelector("#asset-menu");
const quoteValue = document.querySelector("#quote-value");
const balanceValue = document.querySelector("#balance-value");
const stakeInput = document.querySelector("#stake-input");
const activityBody = document.querySelector("#activity-body");
const activityPageBody = document.querySelector("#activity-page-body");
const marketFeedStatus = document.querySelector("#market-feed-status");
const toast = document.querySelector("#toast");
const modal = document.querySelector("#info-modal");

let activeAsset = assets[0];
let accountMode = localStorage.getItem("orbit-account-mode") === "real" ? "real" : "demo";
let prices = [];
let trades = [];
let toastTimeout;
let derivStatus = { configured: false, authorized: false, connected: false, accountId: null, currency: null, accountType: null, realTradingEnabled: false };
let derivSocket = null;
let derivRequestId = 100;
let derivPendingRequests = new Map();
let derivPendingQuote = null;
let derivBalanceAmount = null;
let derivBalanceCurrency = "USD";
let activeTickSubscription = null;
let derivLiveFeed = false;
let marketFeedSocket = null;
const initialMarketQuotes = new Map();

const formatPrice = (price, asset = activeAsset) =>
  price.toLocaleString("en-US", { minimumFractionDigits: asset.precision, maximumFractionDigits: asset.precision });
const formatMoney = (amount) => `$${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const formatProviderMoney = (amount, currency = "USD") => {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
};

function resetPrices() {
  prices = [];
}

function setCanvasSize() {
  const rect = chartCanvas.getBoundingClientRect();
  const pixelRatio = window.devicePixelRatio || 1;
  chartCanvas.width = Math.round(rect.width * pixelRatio);
  chartCanvas.height = Math.round(rect.height * pixelRatio);
  chartContext.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  drawChart();
}

function drawChart() {
  const width = chartCanvas.clientWidth;
  const height = chartCanvas.clientHeight;
  if (!width || !height || prices.length < 2) return;
  chartContext.clearRect(0, 0, width, height);

  const max = Math.max(...prices);
  const min = Math.min(...prices);
  const padding = (max - min || activeAsset.volatility) * 0.18;
  const upper = max + padding;
  const lower = min - padding;
  const chartHeight = height - 14;
  const yFor = (value) => chartHeight - ((value - lower) / (upper - lower)) * chartHeight;

  chartContext.strokeStyle = "rgba(154,163,181,0.18)";
  chartContext.lineWidth = 1;
  chartContext.setLineDash([3, 5]);
  for (let index = 0; index < 4; index += 1) {
    const y = Math.round((chartHeight / 3) * index) + 0.5;
    chartContext.beginPath();
    chartContext.moveTo(0, y);
    chartContext.lineTo(width, y);
    chartContext.stroke();
  }
  chartContext.setLineDash([]);

  const last = prices[prices.length - 1];
  const first = prices[0];
  const lineColor = last >= first ? "#11ae84" : "#ff5967";
  const gradient = chartContext.createLinearGradient(0, 0, 0, chartHeight);
  gradient.addColorStop(0, last >= first ? "rgba(17,174,132,.16)" : "rgba(255,89,103,.14)");
  gradient.addColorStop(1, "rgba(11,14,20,0)");
  chartContext.beginPath();
  prices.forEach((value, index) => {
    const x = (index / (prices.length - 1)) * width;
    const y = yFor(value);
    if (index === 0) chartContext.moveTo(x, y);
    else chartContext.lineTo(x, y);
  });
  chartContext.lineTo(width, chartHeight);
  chartContext.lineTo(0, chartHeight);
  chartContext.closePath();
  chartContext.fillStyle = gradient;
  chartContext.fill();

  chartContext.beginPath();
  prices.forEach((value, index) => {
    const x = (index / (prices.length - 1)) * width;
    const y = yFor(value);
    if (index === 0) chartContext.moveTo(x, y);
    else chartContext.lineTo(x, y);
  });
  chartContext.strokeStyle = lineColor;
  chartContext.lineWidth = 2;
  chartContext.lineJoin = "round";
  chartContext.stroke();

  const currentY = yFor(last);
  chartContext.setLineDash([4, 4]);
  chartContext.strokeStyle = "rgba(255,89,103,.55)";
  chartContext.lineWidth = 1;
  chartContext.beginPath();
  chartContext.moveTo(0, currentY);
  chartContext.lineTo(width, currentY);
  chartContext.stroke();
  chartContext.setLineDash([]);
  chartContext.beginPath();
  chartContext.arc(width - 1, currentY, 3.5, 0, Math.PI * 2);
  chartContext.fillStyle = "#ff5967";
  chartContext.fill();

  const range = Math.max(...prices) - Math.min(...prices) || activeAsset.volatility;
  document.querySelector("#chart-high").textContent = formatPrice(max + range * 0.1);
  document.querySelector("#chart-mid").textContent = formatPrice(last);
  document.querySelector("#chart-low").textContent = formatPrice(min - range * 0.1);
  document.querySelector("#tooltip-value").textContent = formatPrice(last);
  document.querySelector("#chart-tooltip").style.top = `${Math.max(4, Math.min(78, (currentY / height) * 100))}%`;
  quoteValue.textContent = formatPrice(last);
  chartCanvas.setAttribute("aria-label", `Deriv live ${activeAsset.symbol} price chart. Current price ${formatPrice(last)}.`);
  activeAsset.price = last;
}

function updateBalance() {
  const isReal = derivStatus.connected && derivStatus.accountType === "real";
  const label = isReal ? "REAL BALANCE" : "DEMO BALANCE";
  const note = derivStatus.connected
    ? (isReal ? "Real funds · Deriv account" : "Virtual funds · Deriv demo account")
    : "Connect a Deriv account to see your balance";
  const value = derivStatus.connected && Number.isFinite(derivBalanceAmount)
    ? formatProviderMoney(derivBalanceAmount, derivBalanceCurrency)
    : "—";
  balanceValue.textContent = value;
  document.querySelector("#overview-balance-value").textContent = value;
  for (const id of ["#balance-label", "#overview-balance-label"]) {
    const el = document.querySelector(id);
    if (el) el.textContent = label;
  }
  for (const id of ["#balance-note", "#overview-balance-note"]) {
    const el = document.querySelector(id);
    if (el) el.textContent = note;
  }
  const sidebarType = document.querySelector("#sidebar-account-type");
  if (sidebarType) sidebarType.textContent = derivStatus.connected ? (isReal ? "Real account" : "Demo account") : "Not connected";
}

function updatePayout() {
  const amount = Number(stakeInput.value);
  const payout = document.querySelector("#potential-payout");
  const rate = document.querySelector("#payout-rate-label");
  if (derivPendingQuote) {
    payout.textContent = formatProviderMoney(derivPendingQuote.payout, derivPendingQuote.currency);
    rate.textContent = "Deriv quote";
  } else if (derivStatus.connected) {
    payout.textContent = "Request quote";
    rate.textContent = derivStatus.accountType === "real" ? "Real account" : "Demo account";
  } else {
    payout.textContent = "Connect account";
    rate.textContent = "Not connected";
  }
  document.querySelectorAll(".stake-quick button").forEach((button) => {
    button.classList.toggle("selected", Number(button.dataset.stake) === amount);
  });
}

function renderAssets() {
  assetMenu.innerHTML = "";
  assets.forEach((asset) => {
    const option = document.createElement("button");
    option.type = "button";
    option.className = "asset-option";
    option.setAttribute("role", "option");
    option.setAttribute("aria-selected", String(asset === activeAsset));
    option.innerHTML = `<span class="asset-mini">${asset.icon}</span><span><strong>${asset.symbol}</strong><small>${asset.description}</small></span>`;
    option.addEventListener("click", () => selectAsset(asset));
    assetMenu.append(option);
  });
  renderWatchlist();
}

const watchlistOpenPrices = new Map();
function renderWatchlist() {
  const list = document.querySelector("#watchlist-list");
  if (!list) return;
  const query = (document.querySelector("#watchlist-search-input")?.value || "").trim().toLowerCase();
  const visible = assets.filter((asset) => !query
    || asset.symbol.toLowerCase().includes(query)
    || asset.description.toLowerCase().includes(query));
  document.querySelector("#watchlist-count").textContent = `${visible.length} markets`;
  list.innerHTML = "";
  visible.forEach((asset) => {
    if (!watchlistOpenPrices.has(asset.symbol)) watchlistOpenPrices.set(asset.symbol, asset.price);
    const open = watchlistOpenPrices.get(asset.symbol);
    const change = open ? ((asset.price - open) / open) * 100 : 0;
    const item = document.createElement("button");
    item.type = "button";
    item.className = `watchlist-item${asset === activeAsset ? " active" : ""}`;
    item.setAttribute("role", "option");
    item.setAttribute("aria-selected", String(asset === activeAsset));
    item.dataset.symbol = asset.symbol;
    item.innerHTML = `<span class="asset-mini">${asset.icon}</span><span class="wl-copy"><strong>${asset.symbol}</strong><small>${asset.description}</small></span><span><span class="wl-price">${formatPrice(asset.price, asset)}</span><span class="wl-change ${change > 0 ? "result-positive" : change < 0 ? "result-negative" : ""}">${change > 0 ? "+" : ""}${change.toFixed(2)}%</span></span>`;
    item.addEventListener("click", () => selectAsset(asset));
    list.append(item);
  });
  if (!visible.length) {
    list.innerHTML = `<p class="watchlist-note">No markets match “${query}”.</p>`;
  }
}

function updateWatchlistPrices() {
  const list = document.querySelector("#watchlist-list");
  if (!list) return;
  list.querySelectorAll(".watchlist-item").forEach((item) => {
    const asset = assets.find((candidate) => candidate.symbol === item.dataset.symbol);
    if (!asset) return;
    const open = watchlistOpenPrices.get(asset.symbol) || asset.price;
    const change = ((asset.price - open) / open) * 100;
    const priceEl = item.querySelector(".wl-price");
    const changeEl = item.querySelector(".wl-change");
    if (priceEl) priceEl.textContent = formatPrice(asset.price, asset);
    if (changeEl) {
      changeEl.textContent = `${change > 0 ? "+" : ""}${change.toFixed(2)}%`;
      changeEl.classList.toggle("result-positive", change > 0);
      changeEl.classList.toggle("result-negative", change < 0);
    }
  });
}

function selectAsset(asset) {
  activeAsset = asset;
  clearDerivQuote();
  document.querySelector("#asset-icon").textContent = asset.icon;
  document.querySelector("#asset-name").textContent = asset.symbol;
  document.querySelector("#asset-description").textContent = asset.description;
  assetMenu.hidden = true;
  assetPicker.setAttribute("aria-expanded", "false");
  resetPrices();
  renderAssets();
  drawChart();
  renderTrades();
  subscribeToDerivMarket();
  subscribeChartFeed();
}

function setAccountMode(mode) {
  accountMode = mode === "real" ? "real" : "demo";
  localStorage.setItem("orbit-account-mode", accountMode);
  const demoBtn = document.querySelector("#mode-demo");
  const realBtn = document.querySelector("#mode-real");
  demoBtn?.classList.toggle("active", accountMode === "demo");
  realBtn?.classList.toggle("active", accountMode === "real");
  realBtn?.classList.toggle("real-active", accountMode === "real");
  renderDerivStatus();
  if (derivStatus.authorized && !derivStatus.connected) {
    derivAppRequest("/api/deriv/accounts").then((result) => renderDerivAccounts(result.accounts)).catch(() => {});
  }
}

function showToast(message, isError = false) {
  window.clearTimeout(toastTimeout);
  toast.textContent = message;
  toast.classList.toggle("error", isError);
  toast.classList.add("visible");
  toastTimeout = window.setTimeout(() => toast.classList.remove("visible"), 2800);
}

function clearDerivQuote() {
  derivPendingQuote = null;
  document.querySelector("#rise-button strong").textContent = "Rise";
  document.querySelector("#fall-button strong").textContent = "Fall";
  updatePayout();
}

function renderDerivStatus() {
  const connectButton = document.querySelector("#deriv-connect");
  const accountPicker = document.querySelector("#deriv-account-picker");
  const connectedCard = document.querySelector("#deriv-account-connected");
  const reconnectButton = document.querySelector("#deriv-reconnect");
  const stateLabel = document.querySelector("#deriv-state");
  const statusLabel = document.querySelector("#deriv-status-label");
  const note = document.querySelector("#deriv-note");
  const badge = document.querySelector("#trade-mode-badge");
  const disclaimer = document.querySelector("#trade-disclaimer");
  const priceLabel = document.querySelector("#price-source-label");
  const marketStatus = document.querySelector("#market-status-label");
  const quoteChange = document.querySelector("#quote-change-label");

  connectButton.hidden = derivStatus.authorized;
  connectButton.disabled = !derivStatus.configured;
  const isReal = derivStatus.accountType === "real";
  const modePill = document.querySelector("#account-mode-pill");
  if (modePill) {
    modePill.innerHTML = `<span></span> ${derivStatus.connected ? (isReal ? "REAL ACCOUNT" : "DEMO ACCOUNT") : (accountMode === "real" ? "REAL MODE" : "DEMO MODE")}`;
    modePill.classList.toggle("real-mode", derivStatus.connected ? isReal : accountMode === "real");
  }
  const riseBtn = document.querySelector("#rise-button");
  const fallBtn = document.querySelector("#fall-button");
  const canTrade = derivStatus.connected && derivStatus.accountType === accountMode;
  if (riseBtn) riseBtn.disabled = !canTrade;
  if (fallBtn) fallBtn.disabled = !canTrade;
  badge.classList.toggle("real-mode", isReal);
  connectButton.textContent = derivStatus.configured ? "Connect Deriv account" : "Provider setup required";
  accountPicker.hidden = !derivStatus.authorized || derivStatus.connected;
  connectedCard.hidden = !derivStatus.connected;
  reconnectButton.hidden = !derivStatus.connected || derivSocket?.readyState === WebSocket.OPEN;
  stateLabel.classList.toggle("connected", derivStatus.connected);
  stateLabel.textContent = derivStatus.connected
    ? (isReal ? "REAL ACCOUNT CONNECTED" : "DEMO CONNECTED")
    : derivStatus.authorized ? "Choose account" : "Not connected";
  statusLabel.textContent = derivStatus.connected
    ? (isReal ? "Orders use your REAL Deriv account — real money at risk" : "Orders use your selected virtual account")
    : derivStatus.authorized ? "Select a Deriv account" : "Optional provider connection";
  if (derivStatus.connected) {
    document.querySelector("#deriv-account-detail").textContent = `${derivStatus.accountId} · ${derivStatus.currency} · ${isReal ? "REAL" : "DEMO"}`;
    badge.innerHTML = isReal ? "<span></span> DERIV REAL" : "<span></span> DERIV DEMO";
    note.textContent = isReal
      ? "Real-money connection. Contracts use your real Deriv funds — losses are possible."
      : "Demo provider connection. Trades use Deriv virtual funds.";
    disclaimer.textContent = isReal
      ? "This sends REAL contracts to Deriv using your real funds. You can lose money."
      : "This sends demo contracts to Deriv. Quotes are provider data; no real-money trades are placed.";
    if (!derivLiveFeed) priceLabel.textContent = "Waiting for Deriv live price";
    if (!derivLiveFeed) {
      marketStatus.textContent = "Waiting for provider";
      quoteChange.textContent = "Waiting for quote";
    }
  } else {
    badge.innerHTML = "<span></span> NOT CONNECTED";
    disclaimer.textContent = accountMode === "real"
      ? "Real mode: contracts use real money. Connect your real Deriv account to trade."
      : "Demo mode: contracts use virtual funds. Connect your Deriv demo account to trade.";
    if (!derivLiveFeed) {
      priceLabel.textContent = "Deriv live price";
      marketStatus.textContent = "Waiting for Deriv feed";
      quoteChange.textContent = "Waiting for live price";
    }
    if (!derivStatus.configured) {
      note.textContent = "Set DERIV_CLIENT_ID and DERIV_REDIRECT_URI after registering an OAuth app to enable the connection.";
    } else if (derivStatus.authorized) {
      note.textContent = accountMode === "real"
        ? (derivStatus.realTradingEnabled
          ? "Select your REAL USD account. Real money is at risk."
          : "Real-money trading is disabled on this server. Switch to Demo mode.")
        : "Select your USD demo account to trade with virtual funds.";
    } else {
      note.textContent = accountMode === "real"
        ? "Connect to trade on your real Deriv account with real money."
        : "Connect to trade on your Deriv demo account with virtual funds.";
    }
  }
  updateBalance();
  updatePayout();
}

async function derivAppRequest(url, method = "GET", payload) {
  const headers = {};
  const options = { method, credentials: "same-origin", cache: "no-store", headers };
  if (method !== "GET") {
    headers["X-CSRF-Token"] = await window.orbitAuth.getCsrfToken();
    headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(payload || {});
  }
  const response = await fetch(url, options);
  let body = {};
  try {
    body = await response.json();
  } catch {
    throw new Error("The server returned an unreadable response.");
  }
  if (!response.ok) throw new Error(body.error || "The Deriv request failed.");
  return body;
}

function renderDerivAccounts(accounts) {
  const select = document.querySelector("#deriv-account-select");
  const modeAccounts = accounts.filter((account) => account.type === accountMode);
  select.replaceChildren();
  modeAccounts.forEach((account) => {
    const option = document.createElement("option");
    option.value = account.id;
    const typeLabel = account.type === "real" ? "REAL — real money" : "Demo";
    option.textContent = `${account.id} · ${account.currency} · ${typeLabel} · ${account.balance === null ? "—" : formatProviderMoney(account.balance, account.currency)}`;
    select.append(option);
  });
  if (!modeAccounts.length) {
    document.querySelector("#deriv-note").textContent = accountMode === "real"
      ? "No real USD Options account found. Create one in your Deriv account, then reconnect."
      : "No demo USD Options account found. Create one in your Deriv account, then reconnect.";
  }
  document.querySelector("#deriv-account-confirm").disabled = modeAccounts.length === 0;
}

async function loadDerivIntegration() {
  const status = await derivAppRequest("/api/deriv/status");
  derivStatus = status;
  renderDerivStatus();
  if (status.authorized && !status.connected) {
    const result = await derivAppRequest("/api/deriv/accounts");
    renderDerivAccounts(result.accounts);
  }
  if (status.connected) {
    await connectDerivSocket();
  }

  const callbackResult = new URLSearchParams(window.location.search).get("deriv");
  if (callbackResult === "authorized") showToast("Deriv connected. Choose an account to continue.");
  if (callbackResult === "cancelled") showToast("Deriv connection was cancelled.", true);
  if (callbackResult === "invalid-state") showToast("Deriv sign-in expired. Please reconnect.", true);
  if (callbackResult === "setup-required") showToast("Add Deriv OAuth settings to the server first.", true);
  if (callbackResult) window.history.replaceState({}, "", window.location.pathname);
}

async function chooseDerivAccount() {
  const button = document.querySelector("#deriv-account-confirm");
  button.disabled = true;
  try {
    const result = await derivAppRequest("/api/deriv/account", "POST", {
      accountId: document.querySelector("#deriv-account-select").value,
    });
    derivStatus = { ...derivStatus, connected: true, accountId: result.account.id, currency: result.account.currency, accountType: result.account.type || accountMode };
    renderDerivStatus();
    await connectDerivSocket();
  } catch (error) {
    showToast(error.message, true);
  } finally {
    button.disabled = false;
  }
}

async function disconnectDeriv() {
  if (trades.some((trade) => trade.provider && trade.status === "Open")) {
    showToast("Wait for open Deriv contracts to settle before disconnecting.", true);
    return;
  }
  const button = document.querySelector("#deriv-disconnect");
  button.disabled = true;
  try {
    await derivAppRequest("/api/deriv/disconnect", "POST");
    derivSocket?.close();
    derivSocket = null;
    derivLiveFeed = false;
    derivBalanceAmount = null;
    derivStatus = { ...derivStatus, authorized: false, connected: false, accountId: null, currency: null, accountType: null };
    clearDerivQuote();
    renderDerivStatus();
    showToast("Deriv account disconnected.");
  } catch (error) {
    showToast(error.message, true);
  } finally {
    button.disabled = false;
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && derivSocket?.readyState === WebSocket.OPEN) {
    derivSocket.send(JSON.stringify({ balance: 1, subscribe: 1, req_id: ++derivRequestId }));
  }
});

function sendDerivRequest(payload) {
  if (!derivSocket || derivSocket.readyState !== WebSocket.OPEN) {
    return Promise.reject(new Error("Deriv connection is not open."));
  }
  const reqId = ++derivRequestId;
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      derivPendingRequests.delete(reqId);
      reject(new Error("Deriv did not respond in time. Please try again."));
    }, 12000);
    derivPendingRequests.set(reqId, { resolve, reject, timer });
    try {
      derivSocket.send(JSON.stringify({ ...payload, req_id: reqId }));
    } catch (error) {
      window.clearTimeout(timer);
      derivPendingRequests.delete(reqId);
      reject(error);
    }
  });
}

function subscribeToDerivMarket() {
  if (!derivSocket || derivSocket.readyState !== WebSocket.OPEN) return;
  if (activeTickSubscription) {
    derivSocket.send(JSON.stringify({ forget: activeTickSubscription }));
    activeTickSubscription = null;
  }
  derivLiveFeed = false;
  if (derivStatus.connected) {
    document.querySelector("#price-source-label").textContent = "Waiting for Deriv live price";
    document.querySelector("#market-status-label").textContent = "Waiting for provider";
    document.querySelector("#quote-change-label").textContent = "Waiting for quote";
  }
  derivSocket.send(JSON.stringify({ ticks: activeAsset.providerSymbol, subscribe: 1, req_id: ++derivRequestId }));
}

function handleDerivMessage(event) {
  let message;
  try {
    message = JSON.parse(event.data);
  } catch {
    return;
  }
  if (message.data && typeof message.data === "object" && !message.msg_type) {
    message = { ...message.data, req_id: message.req_id ?? message.data.req_id };
  }
  const reqId = message.req_id ?? message.echo_req?.req_id;
  const pending = derivPendingRequests.get(reqId);
  if (pending) {
    derivPendingRequests.delete(reqId);
    window.clearTimeout(pending.timer);
    if (message.error) pending.reject(new Error(message.error.message || "Deriv rejected the request."));
    else pending.resolve(message);
  }

  if (message.balance) {
    const accountBalance = Number(message.balance.balance);
    derivBalanceCurrency = message.balance.currency || derivStatus.currency || "USD";
    if (Number.isFinite(accountBalance)) {
      derivBalanceAmount = accountBalance;
      document.querySelector("#deriv-balance").textContent = formatProviderMoney(accountBalance, derivBalanceCurrency);
    }
  }

  const tick = message.tick || message.data?.tick;
  if (tick && Number.isFinite(Number(tick.quote))
    && (!tick.symbol || tick.symbol === activeAsset.providerSymbol)) {
    const quote = Number(tick.quote);
    if (!derivLiveFeed) prices = [quote, quote];
    else {
      prices.push(quote);
      if (prices.length > 70) prices.shift();
    }
    activeAsset.price = quote;
    if (message.subscription?.id) activeTickSubscription = message.subscription.id;
    document.querySelector("#price-source-label").textContent = "Deriv live market data";
    document.querySelector("#market-status-label").textContent = "Streaming quote";
    document.querySelector("#quote-change-label").textContent = "Deriv market data";
    derivLiveFeed = true;
    updateWatchlistPrices();
    drawChart();
  }

  const openContract = message.proposal_open_contract || message.data?.proposal_open_contract;
  if (openContract?.contract_id) {
    const trade = trades.find((item) => item.contractId === openContract.contract_id);
    if (trade) {
      trade.exit = Number(openContract.exit_tick) || trade.exit;
      if (openContract.is_sold || openContract.is_expired || ["won", "lost", "sold"].includes(openContract.status)) {
        trade.status = openContract.status === "won" ? "Won" : openContract.status === "lost" ? "Lost" : "Settled";
        trade.result = Number(openContract.profit) || 0;
        renderTrades();
      }
    }
  }
}

async function connectDerivSocket() {
  if ([WebSocket.OPEN, WebSocket.CONNECTING].includes(derivSocket?.readyState)) return;
  const reconnectButton = document.querySelector("#deriv-reconnect");
  reconnectButton.hidden = true;
  let socket;
  try {
    const response = await derivAppRequest("/api/deriv/ws-url", "POST");
    socket = new WebSocket(response.url);
  } catch (error) {
    reconnectButton.hidden = !derivStatus.connected;
    throw error;
  }
  derivSocket = socket;
  document.querySelector("#deriv-note").textContent = "Connecting to your Deriv account…";
  await new Promise((resolve, reject) => {
    let opened = false;
    const timeout = window.setTimeout(() => {
      if (!opened) {
        socket.close();
        reject(new Error("Deriv connection timed out."));
      }
    }, 12000);
    socket.onopen = () => {
      opened = true;
      window.clearTimeout(timeout);
      document.querySelector("#deriv-note").textContent = derivStatus.accountType === "real"
        ? "Connected to your REAL account. Contracts use real funds."
        : "Connected to the demo account.";
      document.querySelector("#deriv-reconnect").hidden = true;
      socket.send(JSON.stringify({ balance: 1, subscribe: 1, req_id: ++derivRequestId }));
      sendDerivRequest({ active_symbols: "brief" }).then((result) => {
        const symbols = result.active_symbols || result.data?.active_symbols || [];
        if (Array.isArray(symbols) && !symbols.some((item) => item.symbol === activeAsset.providerSymbol)) {
          document.querySelector("#deriv-note").textContent = `${activeAsset.symbol} is not available on the connected Deriv account.`;
        }
      }).catch((error) => showToast(error.message, true));
      subscribeToDerivMarket();
      resolve();
    };
    socket.onmessage = handleDerivMessage;
    socket.onerror = () => {
      window.clearTimeout(timeout);
      if (!opened) reject(new Error("Could not open the Deriv connection."));
    };
    socket.onclose = () => {
      window.clearTimeout(timeout);
      if (derivSocket === socket) derivSocket = null;
      derivLiveFeed = false;
      activeTickSubscription = null;
      clearDerivQuote();
      if (derivStatus.connected) {
        document.querySelector("#deriv-note").textContent = "Deriv connection closed. Reconnect your account to trade.";
        document.querySelector("#deriv-balance").textContent = "Disconnected";
        document.querySelector("#deriv-reconnect").hidden = false;
        document.querySelector("#price-source-label").textContent = "Waiting for Deriv live price";
        document.querySelector("#market-status-label").textContent = "Provider disconnected";
        document.querySelector("#quote-change-label").textContent = "Waiting for quote";
      }
      for (const [id, request] of derivPendingRequests) {
        window.clearTimeout(request.timer);
        request.reject(new Error("Deriv connection closed."));
        derivPendingRequests.delete(id);
      }
      if (!opened) reject(new Error("Deriv closed the connection."));
    };
  });
}

async function placeDerivTrade(direction) {
  const stake = Number(stakeInput.value);
  if (!Number.isFinite(stake) || stake < 1 || stake > 1000) {
    showToast("Enter a stake between $1 and $1,000.", true);
    stakeInput.focus();
    return;
  }
  if (!derivSocket || derivSocket.readyState !== WebSocket.OPEN) {
    showToast("Deriv connection is not ready. Reconnect and try again.", true);
    return;
  }
  if (!Number.isFinite(derivBalanceAmount)) {
    showToast("Waiting for your Deriv balance. Try again in a moment.", true);
    return;
  }
  if (stake > derivBalanceAmount) {
    showToast("Your Deriv balance is too low for that stake.", true);
    return;
  }

  const duration = Number(document.querySelector("#duration-select").value);
  const quote = derivPendingQuote;
  const quoteMatches = quote
    && quote.direction === direction
    && quote.stake === stake
    && quote.duration === duration
    && quote.asset === activeAsset.symbol
    && quote.expiresAt > Date.now();

  if (quoteMatches) {
    try {
      const response = await sendDerivRequest({ buy: quote.proposalId, price: quote.askPrice });
      const purchased = response.buy || response.data?.buy;
      if (!purchased?.contract_id) throw new Error("Deriv did not confirm the contract.");
      const trade = {
        id: String(purchased.contract_id),
        contractId: purchased.contract_id,
        asset: quote.asset,
        direction,
        stake: Number(purchased.buy_price) || quote.askPrice,
        entry: Number(purchased.entry_spot) || quote.entry,
        duration,
        openedAt: Date.now(),
        expiresAt: Date.now() + duration * 1000,
        status: "Open",
        result: null,
        provider: true,
      };
      trades.unshift(trade);
      clearDerivQuote();
      renderTrades();
      derivSocket.send(JSON.stringify({
        proposal_open_contract: 1,
        contract_id: purchased.contract_id,
        subscribe: 1,
        req_id: ++derivRequestId,
      }));
      showToast(`${direction} contract placed on Deriv.`);
    } catch (error) {
      clearDerivQuote();
      showToast(error.message, true);
    }
    return;
  }

  clearDerivQuote();
  try {
    const response = await sendDerivRequest({
      proposal: 1,
      amount: stake,
      basis: "stake",
      contract_type: direction === "Rise" ? "CALL" : "PUT",
      currency: derivStatus.currency,
      duration,
      duration_unit: "s",
      underlying_symbol: activeAsset.providerSymbol,
    });
    const proposal = response.proposal || response.data?.proposal;
    if (!proposal?.id || !Number.isFinite(Number(proposal.ask_price)) || !Number.isFinite(Number(proposal.payout))) {
      throw new Error("Deriv returned an incomplete contract quote.");
    }
    derivPendingQuote = {
      proposalId: proposal.id,
      askPrice: Number(proposal.ask_price),
      payout: Number(proposal.payout),
      currency: derivStatus.currency || derivBalanceCurrency,
      direction,
      stake,
      duration,
      asset: activeAsset.symbol,
      entry: prices[prices.length - 1],
      expiresAt: Date.now() + 15000,
    };
    document.querySelector(`#${direction === "Rise" ? "rise" : "fall"}-button strong`).textContent = `Confirm ${direction}`;
    updatePayout();
    showToast(`Deriv quote ready. Confirm ${direction} before it expires.`);
  } catch (error) {
    showToast(error.message, true);
  }
}

function placeTrade(direction) {
  if (!derivStatus.connected) {
    showToast("Connect your Deriv account to trade.", true);
    return;
  }
  if (derivStatus.accountType !== accountMode) {
    showToast(`You are connected to a ${derivStatus.accountType} account but ${accountMode} mode is selected. Switch mode or reconnect.`, true);
    return;
  }
  placeDerivTrade(direction);
}

function renderTrades() {
  if (!trades.length) {
    const emptyState = '<tr class="empty-row"><td colspan="5"><span class="empty-icon">↗</span><strong>No trades yet</strong><span>Place a demo trade to see it here.</span></td></tr>';
    activityBody.innerHTML = emptyState;
    activityPageBody.innerHTML = emptyState;
    return;
  }
  activityBody.innerHTML = "";
  trades.slice(0, 8).forEach((trade) => {
    const row = document.createElement("tr");
    const directionClass = trade.direction.toLowerCase();
    const resultClass = trade.result === null ? "" : trade.result >= 0 ? "result-positive" : "result-negative";
    const resultText = trade.result === null ? "—" : `${trade.result > 0 ? "+" : ""}${formatMoney(trade.result)}`;
    const statusClass = trade.status === "Open" ? "open" : "";
    row.innerHTML = `<td class="contract-cell"><span class="contract-direction ${directionClass}">${trade.direction === "Rise" ? "↑" : "↓"}</span>${trade.direction} · ${trade.asset}</td>
      <td>${formatPrice(trade.entry, assets.find((asset) => asset.symbol === trade.asset))}</td>
      <td>${formatMoney(trade.stake)}</td>
      <td class="${resultClass}">${resultText}</td>
      <td><span class="trade-status ${statusClass}">${trade.status === "Open" ? `Open · ${Math.max(0, Math.ceil((trade.expiresAt - Date.now()) / 1000))}s` : trade.status}</span></td>`;
    activityBody.append(row);
  });
  activityPageBody.innerHTML = activityBody.innerHTML;
}

let chartFeedSocket = null;
let chartFeedAppId = null;
async function subscribeChartFeed() {
  if ([WebSocket.OPEN, WebSocket.CONNECTING].includes(chartFeedSocket?.readyState)) return;
  try {
    const response = await fetch("/api/market/config", { credentials: "same-origin", cache: "no-store" });
    const config = await response.json();
    if (!response.ok || !config.appId) return;
    chartFeedAppId = config.appId;
    const socket = new WebSocket(`wss://ws.derivws.com/websockets/v3?app_id=${encodeURIComponent(config.appId)}`);
    chartFeedSocket = socket;
    socket.addEventListener("open", () => {
      socket.send(JSON.stringify({ ticks: activeAsset.providerSymbol, subscribe: 1 }));
    });
    socket.addEventListener("message", (event) => {
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (!message.tick || message.tick.symbol !== activeAsset.providerSymbol) return;
      const quote = Number(message.tick.quote);
      if (!Number.isFinite(quote)) return;
      activeAsset.price = quote;
      prices.push(quote);
      if (prices.length > 70) prices.shift();
      derivLiveFeed = true;
      document.querySelector("#price-source-label").textContent = "Deriv live price";
      document.querySelector("#market-status-label").textContent = "Streaming quote";
      document.querySelector("#quote-change-label").textContent = "Deriv market data";
      updateWatchlistPrices();
      drawChart();
    });
    socket.addEventListener("close", () => {
      if (chartFeedSocket === socket) chartFeedSocket = null;
    });
  } catch {
    // Chart feed is best-effort; the connected-account socket also streams ticks.
  }
}

document.querySelector("#mode-demo")?.addEventListener("click", () => setAccountMode("demo"));
document.querySelector("#mode-real")?.addEventListener("click", () => setAccountMode("real"));

async function connectMarketFeed() {
  if ([WebSocket.OPEN, WebSocket.CONNECTING].includes(marketFeedSocket?.readyState)) return;
  marketFeedStatus.textContent = "Connecting to Deriv…";

  const response = await fetch("/api/market/config", { credentials: "same-origin", cache: "no-store" });
  const config = await response.json();
  if (!response.ok) throw new Error(config.error || "Could not load market data settings.");
  if (!config.appId) {
    marketFeedStatus.textContent = "Set DERIV_APP_ID on the server to enable live quotes.";
    return;
  }

  const socket = new WebSocket(`wss://ws.derivws.com/websockets/v3?app_id=${encodeURIComponent(config.appId)}`);
  marketFeedSocket = socket;
  socket.addEventListener("open", () => {
    marketFeedStatus.textContent = "Connected to Deriv · waiting for quotes";
    for (const asset of assets) {
      socket.send(JSON.stringify({ ticks: asset.providerSymbol, subscribe: 1 }));
    }
  });
  socket.addEventListener("message", (event) => {
    let message;
    try {
      message = JSON.parse(event.data);
    } catch (error) {
      marketFeedStatus.textContent = "Deriv sent an unreadable market-data response.";
      console.error("Could not parse Deriv market data:", error);
      return;
    }
    if (message.error) {
      marketFeedStatus.textContent = `Deriv market data error: ${message.error.message}`;
      return;
    }
    if (!message.tick) return;

    const asset = assets.find((item) => item.providerSymbol === message.tick.symbol);
    const price = Number(message.tick.quote);
    if (!asset || !Number.isFinite(price)) return;
    const row = document.querySelector(`[data-provider-symbol="${asset.providerSymbol}"]`);
    const priceCell = row.querySelector(".market-price");
    const changeCell = row.querySelector(".market-change");
    if (!initialMarketQuotes.has(asset.providerSymbol)) {
      initialMarketQuotes.set(asset.providerSymbol, price);
      priceCell.textContent = formatPrice(price, asset);
      changeCell.textContent = "—";
      return;
    }
    const initialPrice = initialMarketQuotes.get(asset.providerSymbol);
    const change = price - initialPrice;
    const percent = (change / initialPrice) * 100;
    const sign = change > 0 ? "+" : "";
    priceCell.textContent = formatPrice(price, asset);
    changeCell.textContent = `${sign}${formatPrice(change, asset)} (${sign}${percent.toFixed(2)}%)`;
    changeCell.classList.toggle("result-positive", change > 0);
    changeCell.classList.toggle("result-negative", change < 0);
  });
  socket.addEventListener("error", () => {
    marketFeedStatus.textContent = "Deriv feed unavailable on this network — showing real-world prices below.";
  });
  socket.addEventListener("close", () => {
    if (marketFeedSocket === socket) {
      marketFeedSocket = null;
      if (!initialMarketQuotes.size) {
        marketFeedStatus.textContent = "Deriv feed unavailable on this network — showing real-world prices below.";
      } else {
        marketFeedStatus.textContent = "Disconnected from Deriv. Select Connect / retry to reconnect.";
      }
    }
  });
}

function tick() {
  if (trades.some((trade) => trade.status === "Open")) renderTrades();
}

document.querySelector("#watchlist-search-input")?.addEventListener("input", renderWatchlist);

assetPicker.addEventListener("click", () => {
  assetMenu.hidden = !assetMenu.hidden;
  assetPicker.setAttribute("aria-expanded", String(!assetMenu.hidden));
});
document.addEventListener("click", (event) => {
  if (!assetPicker.contains(event.target) && !assetMenu.contains(event.target)) {
    assetMenu.hidden = true;
    assetPicker.setAttribute("aria-expanded", "false");
  }
});
document.querySelectorAll(".stake-quick button").forEach((button) => {
  button.addEventListener("click", () => {
    stakeInput.value = button.dataset.stake;
    clearDerivQuote();
  });
});
stakeInput.addEventListener("input", clearDerivQuote);
document.querySelector("#duration-select").addEventListener("change", clearDerivQuote);
document.querySelector("#rise-button").addEventListener("click", () => placeTrade("Rise"));
document.querySelector("#fall-button").addEventListener("click", () => placeTrade("Fall"));
document.querySelector("#deriv-connect").addEventListener("click", () => {
  if (derivStatus.configured) window.location.assign("/api/deriv/connect");
  else showToast("Configure DERIV_CLIENT_ID and DERIV_REDIRECT_URI on the server first.", true);
});
document.querySelector("#deriv-account-confirm").addEventListener("click", chooseDerivAccount);
document.querySelector("#deriv-disconnect").addEventListener("click", disconnectDeriv);
document.querySelector("#deriv-reconnect").addEventListener("click", () => {
  connectDerivSocket().catch((error) => showToast(error.message, true));
});
document.querySelectorAll(".range-button").forEach((button) => {
  button.addEventListener("click", () => {
    document.querySelectorAll(".range-button").forEach((range) => range.classList.remove("active"));
    button.classList.add("active");
  });
});
function clearActivity() {
  if (trades.some((trade) => trade.status === "Open")) {
    showToast("Wait for open contracts to settle before clearing history.", true);
    return;
  }
  trades = [];
  renderTrades();
  showToast("Activity history cleared.");
}
document.querySelector("#clear-activity").addEventListener("click", clearActivity);
document.querySelector("#clear-activity-page").addEventListener("click", clearActivity);
function sparklineSvg(values, up) {
  if (!values || values.length < 2) return "—";
  const width = 120;
  const height = 32;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const points = values.map((value, index) => {
    const x = (index / (values.length - 1)) * width;
    const y = height - 3 - ((value - min) / range) * (height - 6);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");
  const color = up ? "#1db954" : "#e5484d";
  return `<svg class="trend-sparkline" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" aria-hidden="true"><polyline points="${points}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}

let trendsTimer = null;
async function loadMarketTrends() {
  const body = document.querySelector("#trend-rows");
  const note = document.querySelector("#trends-note");
  try {
    const response = await fetch("/api/market/trends", { credentials: "same-origin", cache: "no-store" });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "Could not load market trends.");
    body.innerHTML = payload.trends.map((trend) => {
      const change = trend.changePercent;
      const changeText = Number.isFinite(change) ? `${change > 0 ? "+" : ""}${change.toFixed(2)}%` : "—";
      const changeClass = change > 0 ? "result-positive" : change < 0 ? "result-negative" : "";
      const priceText = Number(trend.price).toLocaleString("en-US", { minimumFractionDigits: trend.precision, maximumFractionDigits: trend.precision });
      return `<tr class="trend-row" data-trend-id="${trend.id}" tabindex="0" role="button" title="Trade ${trend.name}"><td><strong>${trend.name}</strong><span>${trend.detail}</span></td><td>${sparklineSvg(trend.sparkline, change >= 0)}</td><td class="market-price">${priceText}</td><td class="market-change ${changeClass}">${changeText}</td></tr>`;
    }).join("");
    const trendAssetSymbols = {
      gold: "Gold", silver: "Silver", oil: "Crude Oil", eurusd: "EUR / USD", gbpusd: "GBP / USD",
      usdjpy: "USD / JPY", sp500: "S&P 500", nasdaq: "Nasdaq 100", btc: "BTC / USD", eth: "ETH / USD",
    };
    body.querySelectorAll(".trend-row").forEach((row) => {
      const tradeTrend = () => {
        const trend = payload.trends.find((item) => item.id === row.dataset.trendId);
        if (!trend) return;
        const asset = assets.find((item) => item.symbol === trendAssetSymbols[trend.id]);
        if (!asset) return;
        asset.price = trend.price;
        selectAsset(asset);
        window.location.hash = "trade";
        showToast(`Trading ${asset.symbol} — good luck!`);
      };
      row.addEventListener("click", tradeTrend);
      row.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); tradeTrend(); }
      });
    });
    const when = new Date(payload.fetchedAt).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
    note.textContent = `Indicative prices from Yahoo Finance and CoinGecko · updated ${when}. May be delayed. For information only — not financial advice.`;
    // Fallback: if the Deriv WebSocket feed is unreachable from this network,
    // mirror the real-world prices into the Deriv board so it is never blank.
    if (!initialMarketQuotes.size) {
      for (const trend of payload.trends) {
        const asset = assets.find((item) => item.symbol === trendAssetSymbols[trend.id]);
        if (!asset) continue;
        const row = document.querySelector(`[data-provider-symbol="${asset.providerSymbol}"]`);
        if (!row) continue;
        const priceCell = row.querySelector(".market-price");
        const changeCell = row.querySelector(".market-change");
        priceCell.textContent = formatPrice(trend.price, asset);
        const change = trend.changePercent;
        changeCell.textContent = Number.isFinite(change) ? `${change > 0 ? "+" : ""}${change.toFixed(2)}%` : "—";
        changeCell.classList.toggle("result-positive", change > 0);
        changeCell.classList.toggle("result-negative", change < 0);
      }
    }
  } catch (error) {
    body.innerHTML = `<tr><td colspan="4">${error.message}</td></tr>`;
  }
}

document.querySelector("#market-feed-retry").addEventListener("click", () => {
  if (marketFeedSocket) marketFeedSocket.close();
  marketFeedSocket = null;
  initialMarketQuotes.clear();
  document.querySelectorAll("#live-market-rows .market-price, #live-market-rows .market-change")
    .forEach((cell) => {
      cell.textContent = "—";
      cell.classList.remove("result-positive", "result-negative");
    });
  connectMarketFeed().catch((error) => {
    marketFeedStatus.textContent = error.message;
  });
});
function openInfo() {
  modal.hidden = false;
  document.querySelector("#modal-confirm").focus();
}
function closeInfo() {
  modal.hidden = true;
  document.querySelector("#help-button").focus();
}
document.querySelector("#help-button").addEventListener("click", openInfo);
document.querySelector("#learn-button").addEventListener("click", openInfo);
document.querySelector("#modal-close").addEventListener("click", closeInfo);
document.querySelector("#modal-confirm").addEventListener("click", closeInfo);
modal.addEventListener("click", (event) => {
  if (event.target === modal) closeInfo();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !modal.hidden) closeInfo();
});
window.addEventListener("resize", setCanvasSize);

const workspaceNavLinks = [...document.querySelectorAll(".main-nav .nav-link")];
const workspacePages = [...document.querySelectorAll(".workspace-page")];
const breadcrumbSection = document.querySelector(".breadcrumb strong");
function updateWorkspaceNavigation() {
  const selectedHash = workspaceNavLinks.some((link) => link.hash === window.location.hash)
    ? window.location.hash
    : "#trade";
  const selectedLink = workspaceNavLinks.find((link) => link.hash === selectedHash);
  const selectedPage = selectedHash.slice(1);

  workspaceNavLinks.forEach((link) => {
    const isSelected = link === selectedLink;
    link.classList.toggle("active", isSelected);
    if (isSelected) link.setAttribute("aria-current", "location");
    else link.removeAttribute("aria-current");
  });
  workspacePages.forEach((page) => {
    page.hidden = page.dataset.workspacePage !== selectedPage;
  });
  if (breadcrumbSection) breadcrumbSection.textContent = selectedLink.textContent.trim();
  document.title = `${selectedLink.textContent.trim()} — Orbit — Trading terminal`;
  if (selectedPage === "markets") {
    connectMarketFeed().catch((error) => {
      marketFeedStatus.textContent = error.message;
    });
    loadMarketTrends();
    if (trendsTimer) clearInterval(trendsTimer);
    trendsTimer = setInterval(loadMarketTrends, 60_000);
  } else if (trendsTimer) {
    clearInterval(trendsTimer);
    trendsTimer = null;
  }
}
window.addEventListener("hashchange", updateWorkspaceNavigation);
updateWorkspaceNavigation();

renderAssets();
resetPrices();
setAccountMode(accountMode);
updateBalance();
updatePayout();
setCanvasSize();
subscribeChartFeed();
loadDerivIntegration().catch((error) => {
  document.querySelector("#deriv-note").textContent = error.message;
  showToast(error.message, true);
});
window.setInterval(tick, 900);
window.setInterval(renderTrades, 1000);
