const courseColors = {
  "English for Beginners": "purple",
  "Confident Speaking": "orange",
  "Business English": "green",
  "IELTS Preparation": "blue"
};
const courseIcons = {
  "English for Beginners": "A",
  "Confident Speaking": "◉",
  "Business English": "↗",
  "IELTS Preparation": "✎"
};
const schoolFees = { SD: 127000, SMP: 137000, SMA: 147000 };
let students = [];
let inventoryItems = [];
let expenses = [];
let activeFilter = "all";
let menuStudentId = null;
let menuInventoryId = null;
let menuExpenseId = null;
let toastTimer;
let proofPreviewUrl = null;
let studentProofPreviewUrl = null;
let inventoryAttachmentPreviewUrl = null;
let expenseAttachmentPreviewUrl = null;
let inventoryAttachmentPath = null;
let expenseAttachmentPath = null;
let removeInventoryAttachment = false;
let removeExpenseAttachment = false;
let removeExistingStudentProof = false;
let currentUser = null;
let currentProfile = null;
let sessionUserId = null;
let cloudDataChannel = null;
let cloudDataRefreshTimer = null;
let adminPasswordTargetId = null;
let passwordRecoveryMode = false;
let inventoryLoadError = null;
let expensesLoadError = null;

const elements = {
  rows: document.querySelector("#studentRows"),
  emptyState: document.querySelector("#emptyState"),
  globalSearch: document.querySelector("#globalSearch"),
  tableSearch: document.querySelector("#tableSearch"),
  modal: document.querySelector("#studentModal"),
  form: document.querySelector("#studentForm"),
  toast: document.querySelector("#toast"),
  loginScreen: document.querySelector("#loginScreen"),
  appShell: document.querySelector("#appShell"),
  loginForm: document.querySelector("#loginForm"),
  loginError: document.querySelector("#loginError"),
  passwordResetForm: document.querySelector("#passwordResetForm")
};

const supabaseClient = window.supabase?.createClient(
  window.ADMIN_KURSUSKU_SUPABASE?.url,
  window.ADMIN_KURSUSKU_SUPABASE?.publishableKey
);
const PROOF_BUCKET = "payment-proofs";
const BUSINESS_ATTACHMENT_BUCKET = "business-attachments";

function showLoginError(message) {
  elements.loginError.textContent = message;
  elements.loginError.hidden = !message;
}

function showApplicationError(error, fallback) {
  console.error(fallback, error);
  showToast(error?.message || fallback);
}

function showLoginScreen() {
  currentUser = null;
  currentProfile = null;
  sessionUserId = null;
  students = [];
  inventoryItems = [];
  expenses = [];
  menuStudentId = null;
  menuInventoryId = null;
  menuExpenseId = null;
  document.querySelector(".insight-grid").hidden = false;
  document.querySelector("#studentsSection").hidden = false;
  document.querySelector("#activitySection").hidden = true;
  document.querySelector("#adminsSection").hidden = true;
  document.querySelector("#inventorySection").hidden = true;
  document.querySelector("#expensesSection").hidden = true;
  document.querySelector("#addStudentButton").hidden = false;
  document.querySelector("#addInventoryButton").hidden = true;
  document.querySelector("#addExpenseButton").hidden = true;
  elements.appShell.hidden = true;
  elements.loginScreen.hidden = false;
  elements.loginForm.hidden = false;
  elements.passwordResetForm.hidden = true;
  document.querySelector("#sidebar").classList.remove("open");
  showLoginError("");
}

function mapStudentRow(row, payments) {
  const history = payments
    .filter((payment) => payment.student_id === row.id)
    .map((payment) => ({
      id: payment.id,
      date: payment.paid_at,
      amount: Number(payment.amount) || 0,
      proof: payment.proof_path || null
    }));
  const student = {
    id: row.id,
    name: row.name,
    phone: row.phone || "",
    course: row.course,
    fee: Number(row.fee) || 0,
    dueDate: row.due_date || "",
    status: row.status,
    paymentHistory: history
  };
  if (history.length) student.payment = history[history.length - 1];
  return student;
}

async function loadCloudData() {
  const [studentsResult, paymentsResult, inventoryResult, expensesResult] = await Promise.all([
    supabaseClient.from("students").select("*").order("created_at", { ascending: false }),
    supabaseClient.from("payments").select("*").order("created_at", { ascending: true }),
    supabaseClient.from("inventory_items").select("*").order("created_at", { ascending: false }),
    supabaseClient.from("company_expenses").select("*").order("expense_date", { ascending: false }).order("created_at", { ascending: false })
  ]);
  if (studentsResult.error) throw studentsResult.error;
  if (paymentsResult.error) throw paymentsResult.error;
  inventoryLoadError = inventoryResult.error;
  expensesLoadError = expensesResult.error;
  students = studentsResult.data.map((row) => mapStudentRow(row, paymentsResult.data));
  inventoryItems = inventoryResult.data || [];
  expenses = expensesResult.data || [];
  render();
}

function stopCloudDataSync() {
  if (cloudDataRefreshTimer) {
    window.clearTimeout(cloudDataRefreshTimer);
    cloudDataRefreshTimer = null;
  }
  if (cloudDataChannel) {
    void supabaseClient.removeChannel(cloudDataChannel);
    cloudDataChannel = null;
  }
}

function startCloudDataSync() {
  stopCloudDataSync();
  if (!currentUser) return;

  cloudDataChannel = supabaseClient
    .channel(`course-data-${currentUser.id}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "students" }, scheduleCloudDataRefresh)
    .on("postgres_changes", { event: "*", schema: "public", table: "payments" }, scheduleCloudDataRefresh)
    .on("postgres_changes", { event: "*", schema: "public", table: "inventory_items" }, scheduleCloudDataRefresh)
    .on("postgres_changes", { event: "*", schema: "public", table: "company_expenses" }, scheduleCloudDataRefresh)
    .subscribe((status, error) => {
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        console.error("Sinkronisasi realtime Supabase gagal.", error || status);
        showToast("Sinkronisasi langsung terputus. Muat ulang halaman untuk memperbarui data.");
      }
    });
}

function scheduleCloudDataRefresh() {
  if (cloudDataRefreshTimer) window.clearTimeout(cloudDataRefreshTimer);
  cloudDataRefreshTimer = window.setTimeout(async () => {
    cloudDataRefreshTimer = null;
    if (!currentUser || document.hidden) return;
    try {
      await loadCloudData();
    } catch (error) {
      showApplicationError(error, "Data terbaru tidak dapat disinkronkan.");
    }
  }, 250);
}

async function uploadPaymentProof(studentId, compressedDataUrl) {
  if (!compressedDataUrl) return null;
  const blob = await (await fetch(compressedDataUrl)).blob();
  const path = `${studentId}/${crypto.randomUUID()}.jpg`;
  const { error } = await supabaseClient.storage.from(PROOF_BUCKET).upload(path, blob, {
    contentType: "image/jpeg",
    upsert: false
  });
  if (error) throw error;
  return path;
}

async function getProofUrl(path) {
  const { data, error } = await supabaseClient.storage.from(PROOF_BUCKET).createSignedUrl(path, 300);
  if (error) throw error;
  return data.signedUrl;
}

async function uploadBusinessAttachment(entity, file) {
  const compressedData = await compressProofImage(file);
  const blob = await (await fetch(compressedData)).blob();
  const path = `${entity}/${crypto.randomUUID()}.jpg`;
  const { error } = await supabaseClient.storage.from(BUSINESS_ATTACHMENT_BUCKET).upload(path, blob, {
    contentType: "image/jpeg",
    upsert: false
  });
  if (error) throw error;
  return path;
}

async function getBusinessAttachmentUrl(path) {
  const { data, error } = await supabaseClient.storage.from(BUSINESS_ATTACHMENT_BUCKET).createSignedUrl(path, 300);
  if (error) throw error;
  return data.signedUrl;
}

async function removeBusinessAttachment(path) {
  const { error } = await supabaseClient.storage.from(BUSINESS_ATTACHMENT_BUCKET).remove([path]);
  if (error) throw error;
}

async function openBusinessAttachment(path, title, downloadName) {
  try {
    const imageUrl = await getBusinessAttachmentUrl(path);
    document.querySelector("#proofModalTitle").textContent = title;
    document.querySelector("#proofFullImage").alt = title;
    document.querySelector("#proofFullImage").src = imageUrl;
    document.querySelector("#proofModalDetails").textContent = "";
    const download = document.querySelector("#downloadProofButton");
    download.href = imageUrl;
    download.download = downloadName;
    document.querySelector("#proofModal").hidden = false;
  } catch (error) {
    showApplicationError(error, "Foto lampiran tidak dapat dibuka.");
  }
}

async function addPaymentToCloud(student, date, proofPath) {
  const { error } = await supabaseClient.rpc("record_course_payment", {
    p_student_id: student.id,
    p_amount: Number(student.fee) || 0,
    p_paid_at: date || null,
    p_proof_path: proofPath
  });
  if (error) throw error;
  const payment = { date: date || null, amount: Number(student.fee) || 0, proof: proofPath };
  student.paymentHistory = [...getStudentPayments(student), payment];
  student.payment = payment;
  student.status = "paid";
}

async function refreshProfileAndData(user) {
  const { data, error } = await supabaseClient
    .from("user_profiles")
    .select("id,email,username,role")
    .eq("id", user.id)
    .maybeSingle();
  if (error) throw error;
  if (!data || !["admin", "superadmin"].includes(data.role)) {
    await supabaseClient.auth.signOut();
    throw new Error("Akun ini belum diberi akses admin. Minta superadmin mengatur profil dan role di Supabase.");
  }
  currentUser = user;
  currentProfile = data;
  const displayName = data.username || data.email || user.email || "Admin";
  document.querySelector("#profileEmail").textContent = displayName;
  document.querySelector("#topProfileEmail").textContent = displayName;
  document.querySelector("#profileRole").textContent = data.role === "superadmin" ? "Superadmin" : "Admin";
  document.querySelector("#activityNav").hidden = data.role !== "superadmin";
  document.querySelector("#reportsNav").hidden = data.role !== "superadmin";
  document.querySelector("#adminsNav").hidden = data.role !== "superadmin";
  elements.loginScreen.hidden = true;
  elements.appShell.hidden = false;
  await loadCloudData();
  startCloudDataSync();
}

async function handleAuthSession(session) {
  if (passwordRecoveryMode) return;
  const user = session?.user || null;
  const userId = user?.id || null;
  if (userId === sessionUserId) return;
  sessionUserId = userId;
  if (!userId) stopCloudDataSync();
  currentUser = null;
  currentProfile = null;
  students = [];
  elements.appShell.hidden = true;
  elements.loginScreen.hidden = false;
  if (!user) return;
  try {
    await refreshProfileAndData(user);
  } catch (error) {
    showLoginError(error.message || "Tidak dapat memuat akun admin.");
    if (userId === sessionUserId) sessionUserId = null;
  }
}

async function startApplication() {
  if (!supabaseClient) {
    showLoginError("Konfigurasi Supabase atau library Supabase belum termuat. Periksa supabase-config.js dan koneksi internet.");
    return;
  }
  supabaseClient.auth.onAuthStateChange((_event, session) => {
    if (_event === "PASSWORD_RECOVERY") {
      passwordRecoveryMode = true;
      elements.appShell.hidden = true;
      elements.loginScreen.hidden = false;
      elements.loginForm.hidden = true;
      elements.passwordResetForm.hidden = false;
      document.querySelector("#newPassword").focus();
      return;
    }
    window.setTimeout(() => handleAuthSession(session), 0);
  });
  const { data, error } = await supabaseClient.auth.getSession();
  if (error) {
    showLoginError("Sesi login tidak dapat diperiksa. Muat ulang halaman dan coba lagi.");
    console.error("Sesi Supabase tidak dapat diperiksa.", error);
    return;
  }
  await handleAuthSession(data.session);
}

function formatCurrency(value) {
  return new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(value);
}

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("id-ID", { day: "2-digit", month: "short", year: "numeric" }).format(date);
}

function getStudentPayments(student) {
  const history = Array.isArray(student.paymentHistory) ? [...student.paymentHistory] : [];
  const current = student.payment;
  const hasCurrent = current && history.some((payment) =>
    payment.date === current.date &&
    Number(payment.amount) === Number(current.amount) &&
    (payment.proof || null) === (current.proof || null)
  );
  if (current && !hasCurrent) history.push(current);
  return history;
}

function getUndatedPayments() {
  return students.flatMap((student) => {
    const undated = getStudentPayments(student)
      .filter((payment) => !payment.date || Number.isNaN(new Date(`${payment.date}T00:00:00`).getTime()))
      .map((payment) => ({ student, payment }));
    if (student.status === "paid" && getStudentPayments(student).length === 0) {
      undated.push({ student, payment: { amount: Number(student.fee) || 0 } });
    }
    return undated;
  });
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function initials(name) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] || "").join("").toUpperCase();
}

function getVisibleStudents() {
  const query = `${elements.globalSearch.value} ${elements.tableSearch.value}`.trim().toLocaleLowerCase("id");
  return students.filter((student) => {
    const matchesStatus = activeFilter === "all" || student.status === activeFilter;
    const searchable = `${student.name} ${student.phone || ""} ${student.course} ${student.id}`.toLocaleLowerCase("id");
    return matchesStatus && (!query || searchable.includes(query));
  });
}

function renderRows() {
  const visible = getVisibleStudents();
  elements.rows.innerHTML = visible.map((student, index) => {
    const menu = menuStudentId === student.id
      ? `<div class="row-menu"><button type="button" data-action="edit" data-id="${escapeHtml(student.id)}">Edit data siswa</button><button type="button" data-action="payment" data-id="${escapeHtml(student.id)}">${student.status === "paid" ? "Catat pembayaran baru" : "Catat pembayaran"}</button>${student.status === "paid"
        ? `<button type="button" data-action="toggle-payment" data-id="${escapeHtml(student.id)}">Tandai belum bayar</button>`
        : ""}${student.payment?.proof
        ? `<button type="button" data-action="proof" data-id="${escapeHtml(student.id)}">Lihat bukti pembayaran</button>`
        : ""}<button class="delete-action" type="button" data-action="delete" data-id="${escapeHtml(student.id)}">Hapus siswa</button></div>`
      : "";
    return `<tr>
      <td><div class="student-cell"><span class="student-avatar tone-${index % 4}">${escapeHtml(initials(student.name))}</span><span class="student-name"><strong>${escapeHtml(student.name)}</strong>${student.phone ? `<small>${escapeHtml(student.phone)}</small>` : ""}</span></div></td>
      <td class="course-cell">${escapeHtml(student.course)}</td>
      <td class="fee-cell">${formatCurrency(Number(student.fee) || 0)}</td>
      <td>${formatDate(student.dueDate)}</td>
      <td><span class="status-pill ${student.status === "paid" ? "status-paid" : "status-unpaid"}">${student.status === "paid" ? "Sudah bayar" : "Belum bayar"}</span></td>
      <td class="row-actions"><button class="action-button" type="button" data-action="menu" data-id="${escapeHtml(student.id)}" aria-label="Aksi ${escapeHtml(student.name)}" aria-expanded="${menuStudentId === student.id}">···</button>${menu}</td>
    </tr>`;
  }).join("");
  elements.emptyState.hidden = visible.length > 0;
  document.querySelector("#emptyState strong").textContent = students.length ? "Siswa tidak ditemukan" : "Belum ada data siswa";
  document.querySelector("#emptyState p").textContent = students.length
    ? "Coba ubah kata kunci atau filter yang dipilih."
    : "Tambahkan siswa pertama untuk mulai mengelola kursus.";
  document.querySelector("#tableCount").textContent = `Menampilkan ${visible.length} dari ${students.length} siswa`;
}

function getPaymentTransactions() {
  return students.flatMap((student) => getStudentPayments(student).map((payment) => ({
    ...payment,
    student,
    amount: Number(payment.amount) || Number(student.fee) || 0
  }))).sort((a, b) => (b.date || "").localeCompare(a.date || ""));
}

function renderPaymentRows() {
  const query = document.querySelector("#paymentSearch").value.trim().toLocaleLowerCase("id");
  const transactions = getPaymentTransactions();
  const visible = transactions.filter(({ student }) =>
    `${student.name} ${student.course} ${student.id}`.toLocaleLowerCase("id").includes(query)
  );
  document.querySelector("#paymentRows").innerHTML = visible.map(({ id, date, student, amount, proof }) => `<tr>
    <td>${formatDate(date)}</td>
    <td>${escapeHtml(student.name)}</td>
    <td>${escapeHtml(student.course)}</td>
    <td class="fee-cell">${formatCurrency(amount)}</td>
    <td>${proof && id
      ? `<button class="text-button" type="button" data-payment-proof="${escapeHtml(id)}">Lihat foto</button>`
      : proof
        ? `<button class="text-button" type="button" data-payment-proof-path="${escapeHtml(proof)}" data-student-id="${escapeHtml(student.id)}">Lihat foto</button>`
        : "—"}</td>
  </tr>`).join("");
  document.querySelector("#paymentEmptyState").hidden = visible.length > 0;
  document.querySelector("#paymentEmptyState strong").textContent = transactions.length ? "Transaksi tidak ditemukan" : "Belum ada pembayaran";
  document.querySelector("#paymentEmptyState p").textContent = transactions.length
    ? "Coba ubah kata kunci pencarian."
    : "Transaksi yang dicatat akan tampil di sini.";
  document.querySelector("#paymentCount").textContent = `Menampilkan ${visible.length} dari ${transactions.length} transaksi`;
  document.querySelector("#paymentTotal").textContent =
    `Total diterima: ${formatCurrency(visible.reduce((sum, payment) => sum + payment.amount, 0))}`;
}

function getFinancialReport() {
  const paidStudents = students.filter((student) => student.status === "paid");
  const transactions = getPaymentTransactions();
  const legacyPaidStudents = paidStudents.filter((student) => getStudentPayments(student).length === 0);
  const revenue = transactions.reduce((sum, payment) => sum + payment.amount, 0)
    + legacyPaidStudents.reduce((sum, student) => sum + (Number(student.fee) || 0), 0);
  const expenseTotal = expenses.reduce((sum, expense) => sum + (Number(expense.amount) || 0), 0);
  return {
    paidStudents,
    transactions,
    revenue,
    expenseTotal,
    netBalance: revenue - expenseTotal
  };
}

function renderReports() {
  const { paidStudents, revenue, expenseTotal, netBalance } = getFinancialReport();
  document.querySelector("#reportStudentCount").textContent = String(students.length);
  document.querySelector("#reportPaidCount").textContent = String(paidStudents.length);
  document.querySelector("#reportUnpaidCount").textContent = String(students.length - paidStudents.length);
  document.querySelector("#reportRevenue").textContent = formatCurrency(revenue);
  document.querySelector("#reportExpenses").textContent = formatCurrency(expenseTotal);
  document.querySelector("#reportNetBalance").textContent = formatCurrency(netBalance);

  const courseReports = new Map();
  students.forEach((student) => {
    const report = courseReports.get(student.course) || { students: 0, paid: 0, revenue: 0 };
    report.students += 1;
    if (student.status === "paid") report.paid += 1;
    report.revenue += getStudentPayments(student).reduce((sum, payment) =>
      sum + (Number(payment.amount) || Number(student.fee) || 0), 0);
    if (student.status === "paid" && getStudentPayments(student).length === 0) {
      report.revenue += Number(student.fee) || 0;
    }
    courseReports.set(student.course, report);
  });
  const rows = [...courseReports.entries()].sort((a, b) => b[1].students - a[1].students);
  document.querySelector("#reportCourseRows").innerHTML = rows.map(([course, report]) => `<tr>
    <td>${escapeHtml(course)}</td><td>${report.students}</td><td>${report.paid}</td><td class="fee-cell">${formatCurrency(report.revenue)}</td>
  </tr>`).join("");
  document.querySelector("#reportCourseEmptyState").hidden = rows.length > 0;

  const expenseReports = new Map();
  expenses.forEach((expense) => {
    const report = expenseReports.get(expense.category) || { count: 0, amount: 0 };
    report.count += 1;
    report.amount += Number(expense.amount) || 0;
    expenseReports.set(expense.category, report);
  });
  const expenseRows = [...expenseReports.entries()].sort((a, b) => b[1].amount - a[1].amount);
  document.querySelector("#reportExpenseRows").innerHTML = expenseRows.map(([category, report]) => `<tr>
    <td>${escapeHtml(category)}</td><td>${report.count}</td><td class="fee-cell">${formatCurrency(report.amount)}</td>
  </tr>`).join("");
  document.querySelector("#reportExpenseEmptyState").hidden = expenseRows.length > 0;
}

async function openPaymentProof(payment, student, proofPath = payment?.proof) {
  if (!proofPath) return;
  try {
    const imageUrl = await getProofUrl(proofPath);
    document.querySelector("#proofModalTitle").textContent = "Bukti pembayaran";
    document.querySelector("#proofFullImage").alt = "Foto bukti pembayaran";
    document.querySelector("#proofFullImage").src = imageUrl;
    document.querySelector("#proofModalDetails").textContent =
      `${student.name} · ${formatCurrency(Number(payment?.amount) || Number(student.fee) || 0)} · ${formatDate(payment?.date)}`;
    const download = document.querySelector("#downloadProofButton");
    download.href = imageUrl;
    download.download = `bukti-pembayaran-${student.id}.jpg`;
    document.querySelector("#proofModal").hidden = false;
  } catch (error) {
    showApplicationError(error, "Bukti pembayaran tidak dapat dibuka.");
  }
}

function renderInventoryRows() {
  const query = document.querySelector("#inventorySearch").value.trim().toLocaleLowerCase("id");
  const visible = inventoryItems.filter((item) =>
    `${item.name} ${item.location || ""} ${item.item_condition} ${item.notes || ""}`.toLocaleLowerCase("id").includes(query)
  );
  document.querySelector("#inventoryRows").innerHTML = visible.map((item) => {
    const menu = menuInventoryId === item.id
      ? `<div class="row-menu">${item.attachment_path ? `<button type="button" data-inventory-action="attachment" data-id="${escapeHtml(item.id)}">Lihat foto bukti</button>` : ""}<button type="button" data-inventory-action="edit" data-id="${escapeHtml(item.id)}">Edit barang</button><button class="delete-action" type="button" data-inventory-action="delete" data-id="${escapeHtml(item.id)}">Hapus barang</button></div>`
      : "";
    return `<tr>
      <td><div class="student-cell"><span class="student-avatar">${escapeHtml(initials(item.name))}</span><span class="student-name"><strong>${escapeHtml(item.name)}</strong></span></div></td>
      <td>${Number(item.quantity) || 0}</td>
      <td><span class="inventory-condition condition-${item.item_condition === "Baik" ? "good" : item.item_condition === "Rusak" ? "broken" : "repair"}">${escapeHtml(item.item_condition)}</span></td>
      <td>${escapeHtml(item.location || "—")}</td>
      <td>${formatDate(item.purchase_date)}</td>
      <td class="inventory-notes">${escapeHtml(item.notes || "—")}</td>
      <td class="row-actions"><button class="action-button" type="button" data-inventory-action="menu" data-id="${escapeHtml(item.id)}" aria-label="Aksi ${escapeHtml(item.name)}" aria-expanded="${menuInventoryId === item.id}">···</button>${menu}</td>
    </tr>`;
  }).join("");
  document.querySelector("#inventoryEmptyState").hidden = visible.length > 0;
  document.querySelector("#inventoryEmptyState strong").textContent = inventoryItems.length ? "Barang tidak ditemukan" : "Belum ada inventaris";
  document.querySelector("#inventoryEmptyState p").textContent = inventoryItems.length
    ? "Coba ubah kata kunci pencarian."
    : "Tambahkan barang pertama untuk mulai mencatat inventaris.";
  document.querySelector("#inventoryCount").textContent = `Menampilkan ${visible.length} dari ${inventoryItems.length} barang`;
}

function renderExpenseRows() {
  const query = document.querySelector("#expenseSearch").value.trim().toLocaleLowerCase("id");
  const visible = expenses.filter((item) =>
    `${item.category} ${item.payment_method} ${item.notes || ""}`.toLocaleLowerCase("id").includes(query)
  );
  document.querySelector("#expenseRows").innerHTML = visible.map((item) => {
    const menu = menuExpenseId === item.id
      ? `<div class="row-menu">${item.attachment_path ? `<button type="button" data-expense-action="attachment" data-id="${escapeHtml(item.id)}">Lihat foto bukti</button>` : ""}<button type="button" data-expense-action="edit" data-id="${escapeHtml(item.id)}">Edit pengeluaran</button><button class="delete-action" type="button" data-expense-action="delete" data-id="${escapeHtml(item.id)}">Hapus pengeluaran</button></div>`
      : "";
    return `<tr>
      <td>${formatDate(item.expense_date)}</td>
      <td><span class="expense-category">${escapeHtml(item.category)}</span></td>
      <td class="fee-cell">${formatCurrency(Number(item.amount) || 0)}</td>
      <td>${escapeHtml(item.payment_method)}</td>
      <td class="inventory-notes">${escapeHtml(item.notes || "—")}</td>
      <td class="row-actions"><button class="action-button" type="button" data-expense-action="menu" data-id="${escapeHtml(item.id)}" aria-label="Aksi pengeluaran ${escapeHtml(item.category)}" aria-expanded="${menuExpenseId === item.id}">···</button>${menu}</td>
    </tr>`;
  }).join("");
  document.querySelector("#expenseEmptyState").hidden = visible.length > 0;
  document.querySelector("#expenseEmptyState strong").textContent = expenses.length ? "Transaksi tidak ditemukan" : "Belum ada pengeluaran";
  document.querySelector("#expenseEmptyState p").textContent = expenses.length
    ? "Coba ubah kata kunci pencarian."
    : "Tambahkan transaksi pertama untuk mulai mencatat pengeluaran.";
  document.querySelector("#expenseCount").textContent = `Menampilkan ${visible.length} dari ${expenses.length} transaksi`;
  const total = visible.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
  document.querySelector("#expenseTotal").textContent = `Total ditampilkan: ${formatCurrency(total)}`;
}

function renderStats() {
  const paid = students.filter((student) => student.status === "paid");
  const unpaid = students.length - paid.length;
  document.querySelector("#countAll").textContent = students.length;
  document.querySelector("#countPaid").textContent = paid.length;
  document.querySelector("#countUnpaid").textContent = unpaid;
}

function renderChart() {
  const { start, end } = getChartDateRange();
  const chart = document.querySelector("#revenueChart");
  const revenueElement = document.querySelector("#chartRevenue");
  const countElement = document.querySelector("#chartPaymentCount");
  const summaryElement = document.querySelector("#chartDateSummary");
  const footnoteElement = document.querySelector("#chartFootnote");
  const startTime = start.getTime();
  const endTime = end.getTime();
  const dateOptions = { day: "numeric", month: "short", year: "numeric" };

  if (Number.isNaN(startTime) || Number.isNaN(endTime) || startTime > endTime) {
    revenueElement.textContent = formatCurrency(0);
    countElement.textContent = "0 pembayaran";
    summaryElement.textContent = "Pilih rentang tanggal yang valid.";
    footnoteElement.textContent = "";
    chart.innerHTML = "";
    return;
  }

  const startMonth = new Date(start.getFullYear(), start.getMonth(), 1);
  const endMonth = new Date(end.getFullYear(), end.getMonth(), 1);
  const months = [];
  for (const month = new Date(startMonth); month <= endMonth; month.setMonth(month.getMonth() + 1)) {
    const monthStart = new Date(month.getFullYear(), month.getMonth(), 1);
    const monthEnd = new Date(month.getFullYear(), month.getMonth() + 1, 0, 23, 59, 59, 999);
    const periodStart = Math.max(startTime, monthStart.getTime());
    const periodEnd = Math.min(endTime, monthEnd.getTime());
    const payments = students.flatMap((student) => getStudentPayments(student)
      .filter((payment) => {
        if (!payment.date) return false;
        const date = new Date(`${payment.date}T00:00:00`);
        return !Number.isNaN(date.getTime()) && date.getTime() >= periodStart && date.getTime() <= periodEnd;
      })
      .map((payment) => ({ student, payment })));
    const total = payments.reduce((sum, { student, payment }) =>
      sum + (Number(payment.amount) || Number(student.fee) || 0), 0);
    months.push({ date: monthStart, total, count: payments.length });
  }

  const matchingPayments = students.flatMap((student) => getStudentPayments(student)
    .filter((payment) => {
      if (!payment.date) return false;
      const date = new Date(`${payment.date}T00:00:00`);
      return !Number.isNaN(date.getTime()) && date.getTime() >= startTime && date.getTime() <= endTime;
    })
    .map((payment) => ({ student, payment })));
  const totalRevenue = matchingPayments.reduce((sum, { student, payment }) =>
    sum + (Number(payment.amount) || Number(student.fee) || 0), 0);
  const undatedPayments = getUndatedPayments();
  const undatedRevenue = undatedPayments.reduce((sum, { student, payment }) =>
    sum + (Number(payment.amount) || Number(student.fee) || 0), 0);
  const displayedRevenue = totalRevenue + undatedRevenue;
  if (undatedPayments.length) {
    months.push({ date: null, label: "Tanpa tgl", total: undatedRevenue, count: undatedPayments.length });
  }
  const max = Math.max(...months.map((month) => month.total), 1);
  chart.style.setProperty("--chart-columns", String(months.length));
  revenueElement.textContent = formatCurrency(displayedRevenue);
  countElement.textContent = `${matchingPayments.length + undatedPayments.length} pembayaran`;
  summaryElement.textContent =
    `${new Intl.DateTimeFormat("id-ID", dateOptions).format(start)} – ${new Intl.DateTimeFormat("id-ID", dateOptions).format(end)}`;
  footnoteElement.textContent = undatedPayments.length
    ? `${undatedPayments.length} pembayaran tanpa tanggal (${formatCurrency(undatedRevenue)}) tetap masuk total dan ditampilkan terpisah.`
    : "Pendapatan dihitung dari tanggal transaksi pembayaran yang tercatat.";
  chart.innerHTML = months.map(({ date, label: specialLabel, total, count }) => {
    const label = specialLabel || new Intl.DateTimeFormat("id-ID", { month: "short", year: "2-digit" }).format(date);
    const height = total ? Math.max(8, Math.round((total / max) * 100)) : 0;
    return `<div class="chart-column${date ? "" : " undated-column"}" title="${escapeHtml(label)}: ${escapeHtml(formatCurrency(total))} (${count} pembayaran)"><div class="chart-bar" style="height:${height}%"></div><span>${escapeHtml(label)}</span></div>`;
  }).join("");
}

function getChartDateRange() {
  const preset = document.querySelector("#chartRangePreset").value;
  if (preset === "year") {
    const year = Number(document.querySelector("#chartYear").value);
    return { start: new Date(year, 0, 1), end: new Date(year, 11, 31, 23, 59, 59, 999) };
  }
  if (preset === "custom") {
    const startValue = document.querySelector("#chartStartDate").value;
    const endValue = document.querySelector("#chartEndDate").value;
    return {
      start: startValue ? new Date(`${startValue}T00:00:00`) : new Date(NaN),
      end: endValue ? new Date(`${endValue}T23:59:59.999`) : new Date(NaN)
    };
  }
  const now = new Date();
  return {
    start: new Date(now.getFullYear(), now.getMonth() - 11, 1),
    end: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999)
  };
}

function updateChartFilters() {
  const preset = document.querySelector("#chartRangePreset").value;
  document.querySelector("#chartYearFilter").hidden = preset !== "year";
  document.querySelector("#chartDateFilters").hidden = preset !== "custom";
  if (preset === "custom") {
    const range = getChartDateRange();
    if (Number.isNaN(range.start.getTime()) || Number.isNaN(range.end.getTime())) {
      const now = new Date();
      const start = new Date(now.getFullYear(), now.getMonth() - 11, 1);
      document.querySelector("#chartStartDate").value = formatInputDate(start);
      document.querySelector("#chartEndDate").value = formatInputDate(now);
    }
  }
  renderChart();
}

function formatInputDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function initializeChartFilters() {
  const now = new Date();
  const currentYear = now.getFullYear();
  const recordedYears = students
    .flatMap((student) => getStudentPayments(student).map((payment) => payment.date))
    .filter(Boolean)
    .map((date) => Number(date.slice(0, 4)))
    .filter((year) => Number.isInteger(year) && year <= currentYear);
  const firstYear = Math.min(currentYear - 10, ...recordedYears);
  const yearSelect = document.querySelector("#chartYear");
  yearSelect.innerHTML = Array.from({ length: currentYear - firstYear + 1 }, (_, index) => {
    const year = currentYear - index;
    return `<option value="${year}">${year}</option>`;
  }).join("");
  yearSelect.value = String(currentYear);
  const start = new Date(currentYear, now.getMonth() - 11, 1);
  document.querySelector("#chartStartDate").value = formatInputDate(start);
  document.querySelector("#chartEndDate").value = formatInputDate(now);
}

function renderCourses() {
  const counts = students.reduce((result, student) => {
    result[student.course] = (result[student.course] || 0) + 1;
    return result;
  }, {});
  const courses = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  const max = courses.length ? courses[0][1] : 0;
  document.querySelector("#courseList").innerHTML = courses.length
    ? courses.map(([name, count]) => `<div class="course-item"><span class="course-icon ${courseColors[name] || "purple"}">${courseIcons[name] || "A"}</span><span class="course-meta"><strong>${escapeHtml(name)}</strong><small>${max ? Math.round(count / max * 100) : 0}% dari kelas terpopuler</small></span><span class="course-count">${count} siswa</span></div>`).join("")
    : `<p class="page-subtitle">Belum ada data kelas.</p>`;
}

function render() {
  renderStats();
  renderRows();
  renderPaymentRows();
  renderReports();
  renderInventoryRows();
  renderExpenseRows();
  renderCourses();
  renderChart();
}

async function loadActivityLogs() {
  if (currentProfile?.role !== "superadmin") {
    document.querySelector("#activityNav").hidden = true;
    document.querySelector("#activitySection").hidden = true;
    document.querySelector("#activityRows").innerHTML = "";
    return;
  }
  const rows = document.querySelector("#activityRows");
  rows.innerHTML = "";
  const { data: logs, error: logsError } = await supabaseClient
    .from("activity_logs")
    .select("id,actor_id,action,entity_type,entity_id,details,created_at")
    .order("created_at", { ascending: false })
    .limit(100);
  if (logsError) {
    showApplicationError(logsError, "Log aktivitas tidak dapat dimuat.");
    return;
  }
  const { data: profiles, error: profilesError } = await supabaseClient
    .from("user_profiles")
    .select("id,email,username");
  if (profilesError) {
    showApplicationError(profilesError, "Daftar admin tidak dapat dimuat.");
    return;
  }
  const nameById = new Map(profiles.map((profile) => [profile.id, profile.username || profile.email]));
  rows.innerHTML = logs.map((log) => {
    const date = new Date(log.created_at);
    const timestamp = Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("id-ID");
    let details = log.details?.name || log.entity_id || "—";
    if (log.entity_type === "payments" && log.details?.amount != null) {
      details = `${formatCurrency(Number(log.details.amount) || 0)} · ${formatDate(log.details.paid_at)}`;
    } else if (log.entity_type === "company_expenses" && log.details?.amount != null) {
      details = `${log.details.category} · ${formatCurrency(Number(log.details.amount) || 0)} · ${formatDate(log.details.expense_date)}`;
    } else if (log.entity_type === "inventory_items" && log.details?.name) {
      details = `${log.details.name} · ${log.details.quantity} unit · ${log.details.condition}`;
    }
    const action = { insert: "Menambahkan", update: "Memperbarui", delete: "Menghapus" }[log.action] || log.action;
    const entity = {
      students: "siswa",
      payments: "pembayaran",
      inventory_items: "inventaris",
      company_expenses: "pengeluaran"
    }[log.entity_type] || log.entity_type;
    return `<tr><td>${escapeHtml(timestamp)}</td><td>${escapeHtml(nameById.get(log.actor_id) || "Admin")}</td><td>${escapeHtml(`${action} ${entity}`)}</td><td>${escapeHtml(String(details))}</td></tr>`;
  }).join("");
  document.querySelector("#activityEmptyState").hidden = logs.length > 0;
}

async function callUsernameAdminFunction(body) {
  const { data, error } = await supabaseClient.functions.invoke("username-admin", { body });
  if (error) {
    let message = error.message;
    if (error.context instanceof Response) {
      const responseText = await error.context.clone().text();
      try {
        const responseBody = JSON.parse(responseText);
        if (typeof responseBody.error === "string") message = responseBody.error;
      } catch {
        if (responseText) message = responseText;
      }
    }
    throw new Error(message);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

async function loadAdminUsers() {
  if (currentProfile?.role !== "superadmin") return;
  const rows = document.querySelector("#adminRows");
  rows.innerHTML = "";
  try {
    const { users } = await callUsernameAdminFunction({ action: "list" });
    rows.innerHTML = users.map((user) => `<tr>
      <td><form class="admin-username-form" data-admin-username-form data-user-id="${escapeHtml(user.id)}">
        <input aria-label="Username admin" type="text" minlength="3" maxlength="32" value="${escapeHtml(user.username || "")}" placeholder="Atur username" required>
        <button class="button button-outline" type="submit">Simpan username</button>
      </form></td>
      <td>${user.role === "superadmin" ? "Superadmin" : "Admin"}</td>
      <td>${user.role === "admin" ? `<div class="admin-row-actions"><button class="button button-outline" type="button" data-reset-admin="${escapeHtml(user.id)}">Atur ulang kata sandi</button><button class="button button-danger" type="button" data-delete-admin="${escapeHtml(user.id)}">Hapus admin</button></div>` : "—"}</td>
    </tr>`).join("");
    document.querySelector("#adminEmptyState").hidden = users.length > 0;
  } catch (error) {
    showApplicationError(error, "Daftar admin tidak dapat dimuat.");
  }
}

function setView(view) {
  const views = {
    dashboard: ["Dashboard", "Pantau aktivitas kursus dan pembayaran siswa hari ini.", "Siswa terbaru"],
    students: ["Data siswa", "Kelola profil, program kursus, dan pembayaran siswa.", "Semua siswa"],
    payments: ["Pembayaran", "Riwayat transaksi dan bukti pembayaran siswa.", "Riwayat pembayaran"],
    reports: ["Laporan", "Ringkasan siswa, kelas, dan pemasukan kursus.", "Data siswa"],
    inventory: ["Inventaris", "Catat dan kelola inventaris perusahaan.", "Inventaris perusahaan"],
    expenses: ["Pengeluaran", "Catat dan pantau pengeluaran perusahaan.", "Pengeluaran perusahaan"],
    activity: ["Aktivitas", "Riwayat perubahan yang dilakukan oleh admin.", "Log aktivitas"],
    admins: ["Kelola admin", "Atur akun dan akses admin kursus.", "Daftar admin"]
  };
  if (["activity", "reports", "admins"].includes(view) && currentProfile?.role !== "superadmin") {
    showToast(view === "activity"
      ? "Log aktivitas hanya dapat dilihat oleh superadmin."
      : view === "reports" ? "Laporan hanya dapat dilihat oleh superadmin." : "Kelola admin hanya dapat diakses superadmin.");
    view = "dashboard";
  }
  const [title, subtitle, tableTitle] = views[view] || views.dashboard;
  document.querySelector("#breadcrumbCurrent").textContent = title;
  document.querySelector("#pageTitle").textContent = title;
  document.querySelector("#pageSubtitle").textContent = subtitle;
  document.querySelector("#tableTitle").textContent = tableTitle;
  document.querySelectorAll(".nav-link").forEach((link) => link.classList.toggle("active", link.dataset.view === view));
  const isDedicatedView = ["activity", "payments", "reports", "inventory", "expenses", "admins"].includes(view);
  document.querySelector(".insight-grid").hidden = isDedicatedView;
  document.querySelector("#studentsSection").hidden = isDedicatedView;
  document.querySelector("#activitySection").hidden = view !== "activity";
  document.querySelector("#adminsSection").hidden = view !== "admins";
  document.querySelector("#paymentsSection").hidden = view !== "payments";
  document.querySelector("#reportsSection").hidden = view !== "reports";
  document.querySelector("#inventorySection").hidden = view !== "inventory";
  document.querySelector("#expensesSection").hidden = view !== "expenses";
  document.querySelector("#addStudentButton").hidden = isDedicatedView;
  document.querySelector("#addInventoryButton").hidden = view !== "inventory";
  document.querySelector("#addExpenseButton").hidden = view !== "expenses";
  if (view === "dashboard") {
    window.scrollTo({ top: 0, behavior: "smooth" });
    return;
  }
  if (view === "inventory") {
    document.querySelector("#inventorySection").scrollIntoView({ behavior: "smooth", block: "start" });
    if (inventoryLoadError) {
      console.error("Inventaris gagal dimuat.", inventoryLoadError);
      showToast("Inventaris belum dapat dimuat. Jalankan ulang supabase-setup.sql di Supabase SQL Editor.");
    }
  }
  if (view === "payments") {
    document.querySelector("#paymentsSection").scrollIntoView({ behavior: "smooth", block: "start" });
  }
  if (view === "reports") {
    document.querySelector("#reportsSection").scrollIntoView({ behavior: "smooth", block: "start" });
  }
  if (view === "expenses") {
    document.querySelector("#expensesSection").scrollIntoView({ behavior: "smooth", block: "start" });
    if (expensesLoadError) {
      console.error("Pengeluaran gagal dimuat.", expensesLoadError);
      showToast("Pengeluaran belum tersedia. Jalankan ulang supabase-setup.sql di Supabase SQL Editor.");
    }
  }
  if (!isDedicatedView) document.querySelector("#studentsSection").scrollIntoView({ behavior: "smooth", block: "start" });
  if (view === "activity") loadActivityLogs();
  if (view === "admins") {
    document.querySelector("#adminsSection").scrollIntoView({ behavior: "smooth", block: "start" });
    loadAdminUsers();
  }
  if (view === "students") setFilter("all");
}

function setFilter(filter) {
  activeFilter = filter;
  document.querySelectorAll(".filter-tab").forEach((button) => button.classList.toggle("active", button.dataset.filter === filter));
  renderRows();
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add("show");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => elements.toast.classList.remove("show"), 2800);
}

function clearInventoryAttachmentPreview() {
  document.querySelector("#inventoryAttachmentFile").value = "";
  document.querySelector("#inventoryAttachmentPreview").hidden = true;
  document.querySelector("#inventoryAttachmentPreviewImage").removeAttribute("src");
  if (inventoryAttachmentPreviewUrl) URL.revokeObjectURL(inventoryAttachmentPreviewUrl);
  inventoryAttachmentPreviewUrl = null;
}

function clearExpenseAttachmentPreview() {
  document.querySelector("#expenseAttachmentFile").value = "";
  document.querySelector("#expenseAttachmentPreview").hidden = true;
  document.querySelector("#expenseAttachmentPreviewImage").removeAttribute("src");
  if (expenseAttachmentPreviewUrl) URL.revokeObjectURL(expenseAttachmentPreviewUrl);
  expenseAttachmentPreviewUrl = null;
}

async function showExistingBusinessAttachment(entity, path) {
  if (!path) return;
  try {
    const url = await getBusinessAttachmentUrl(path);
    const isInventory = entity === "inventory";
    const currentPath = isInventory ? inventoryAttachmentPath : expenseAttachmentPath;
    const modal = document.querySelector(isInventory ? "#inventoryModal" : "#expenseModal");
    const file = document.querySelector(isInventory ? "#inventoryAttachmentFile" : "#expenseAttachmentFile");
    const preview = document.querySelector(isInventory ? "#inventoryAttachmentPreview" : "#expenseAttachmentPreview");
    const image = document.querySelector(isInventory ? "#inventoryAttachmentPreviewImage" : "#expenseAttachmentPreviewImage");
    if (currentPath !== path || modal.hidden || file.files.length || (isInventory ? removeInventoryAttachment : removeExpenseAttachment)) return;
    image.src = url;
    preview.hidden = false;
  } catch (error) {
    showApplicationError(error, "Foto lampiran tidak dapat dimuat.");
  }
}

function openInventoryModal(item) {
  clearInventoryAttachmentPreview();
  const form = document.querySelector("#inventoryForm");
  form.reset();
  document.querySelector("#inventoryId").value = item?.id || "";
  document.querySelector("#inventoryModalTitle").textContent = item ? "Edit barang" : "Tambah barang";
  document.querySelector("#saveInventoryButton").textContent = item ? "Simpan perubahan" : "Simpan barang";
  document.querySelector("#inventoryName").value = item?.name || "";
  document.querySelector("#inventoryQuantity").value = item ? item.quantity : 1;
  document.querySelector("#inventoryCondition").value = item?.item_condition || "Baik";
  document.querySelector("#inventoryLocation").value = item?.location || "";
  document.querySelector("#inventoryPurchaseDate").value = item?.purchase_date || "";
  document.querySelector("#inventoryNotes").value = item?.notes || "";
  inventoryAttachmentPath = item?.attachment_path || null;
  removeInventoryAttachment = false;
  document.querySelector("#inventoryModal").hidden = false;
  if (inventoryAttachmentPath) showExistingBusinessAttachment("inventory", inventoryAttachmentPath);
  document.querySelector("#inventoryName").focus();
}

function closeInventoryModal() {
  document.querySelector("#inventoryModal").hidden = true;
  clearInventoryAttachmentPreview();
  inventoryAttachmentPath = null;
  removeInventoryAttachment = false;
  document.querySelector("#inventoryForm").reset();
}

function openExpenseModal(item) {
  clearExpenseAttachmentPreview();
  const form = document.querySelector("#expenseForm");
  form.reset();
  document.querySelector("#expenseId").value = item?.id || "";
  document.querySelector("#expenseModalTitle").textContent = item ? "Edit pengeluaran" : "Tambah pengeluaran";
  document.querySelector("#saveExpenseButton").textContent = item ? "Simpan perubahan" : "Simpan pengeluaran";
  document.querySelector("#expenseCategory").value = item?.category || "Operasional";
  document.querySelector("#expenseAmount").value = item?.amount ?? "";
  document.querySelector("#expenseDate").value = item?.expense_date || new Date().toISOString().slice(0, 10);
  document.querySelector("#expenseMethod").value = item?.payment_method || "Tunai";
  document.querySelector("#expenseNotes").value = item?.notes || "";
  expenseAttachmentPath = item?.attachment_path || null;
  removeExpenseAttachment = false;
  document.querySelector("#expenseModal").hidden = false;
  if (expenseAttachmentPath) showExistingBusinessAttachment("expense", expenseAttachmentPath);
  document.querySelector("#expenseAmount").focus();
}

function closeExpenseModal() {
  document.querySelector("#expenseModal").hidden = true;
  clearExpenseAttachmentPreview();
  expenseAttachmentPath = null;
  removeExpenseAttachment = false;
  document.querySelector("#expenseForm").reset();
}

function openModal(student) {
  clearStudentProofPreview();
  elements.form.reset();
  document.querySelector("#studentId").value = student ? student.id : "";
  document.querySelector("#modalTitle").textContent = student ? "Edit data siswa" : "Tambah siswa baru";
  document.querySelector("#saveStudentButton").textContent = student ? "Simpan perubahan" : "Simpan siswa";
  document.querySelector("#studentName").value = student?.name || "";
  document.querySelector("#studentPhone").value = student?.phone || "";
  document.querySelector("#studentCourse").value = student?.course || "SD";
  document.querySelector("#studentFee").value = student ? student.fee : 127000;
  document.querySelector("#studentDue").value = student?.dueDate || new Date().toISOString().slice(0, 10);
  document.querySelector("#studentStatus").value = student?.status || "unpaid";
  document.querySelector("#studentPaymentDate").value = student?.payment?.date || new Date().toISOString().slice(0, 10);
  removeExistingStudentProof = false;
  if (student?.payment?.proof) {
    getProofUrl(student.payment.proof)
      .then(showStudentProofPreview)
      .catch((error) => showApplicationError(error, "Bukti pembayaran tidak dapat dimuat."));
  }
  updateStudentPaymentFields();
  elements.modal.hidden = false;
  document.querySelector("#studentName").focus();
}

function closeModal() {
  elements.modal.hidden = true;
  clearStudentProofPreview();
}

function updateStudentPaymentFields() {
  const isPaid = document.querySelector("#studentStatus").value === "paid";
  const fields = document.querySelector("#studentPaymentFields");
  const date = document.querySelector("#studentPaymentDate");
  fields.hidden = !isPaid;
  date.required = isPaid;
}

function showStudentProofPreview(src) {
  document.querySelector("#studentProofPreviewImage").src = src;
  document.querySelector("#studentProofPreview").hidden = false;
}

function clearStudentProofPreview() {
  document.querySelector("#studentProofFile").value = "";
  document.querySelector("#studentProofPreview").hidden = true;
  document.querySelector("#studentProofPreviewImage").removeAttribute("src");
  if (studentProofPreviewUrl) URL.revokeObjectURL(studentProofPreviewUrl);
  studentProofPreviewUrl = null;
}

function openPaymentModal(student) {
  document.querySelector("#paymentForm").reset();
  document.querySelector("#paymentStudentId").value = student.id;
  document.querySelector("#paymentStudentName").textContent = `${student.name} · ${student.course}`;
  document.querySelector("#paymentAmount").textContent = formatCurrency(Number(student.fee) || 0);
  document.querySelector("#paymentDate").value = new Date().toISOString().slice(0, 10);
  document.querySelector("#proofPreview").hidden = true;
  document.querySelector("#proofPreviewImage").removeAttribute("src");
  if (proofPreviewUrl) URL.revokeObjectURL(proofPreviewUrl);
  proofPreviewUrl = null;
  document.querySelector("#savePaymentButton").disabled = false;
  document.querySelector("#paymentModal").hidden = false;
  document.querySelector("#paymentDate").focus();
}

function closePaymentModal() {
  document.querySelector("#paymentModal").hidden = true;
  document.querySelector("#paymentForm").reset();
  document.querySelector("#proofPreview").hidden = true;
  document.querySelector("#proofPreviewImage").removeAttribute("src");
  if (proofPreviewUrl) URL.revokeObjectURL(proofPreviewUrl);
  proofPreviewUrl = null;
}

async function openProofModal(student) {
  if (!student.payment?.proof) {
    showToast("Foto bukti pembayaran belum tersedia.");
    return;
  }
  try {
    const imageUrl = await getProofUrl(student.payment.proof);
    const image = document.querySelector("#proofFullImage");
    const download = document.querySelector("#downloadProofButton");
    document.querySelector("#proofModalTitle").textContent = "Bukti pembayaran";
    image.alt = "Foto bukti pembayaran";
    image.src = imageUrl;
    document.querySelector("#proofModalDetails").textContent =
      `${student.name} · ${formatCurrency(Number(student.payment.amount) || 0)} · ${formatDate(student.payment.date)}`;
    download.href = imageUrl;
    download.download = `bukti-pembayaran-${student.id}.jpg`;
    document.querySelector("#proofModal").hidden = false;
  } catch (error) {
    showApplicationError(error, "Bukti pembayaran tidak dapat dibuka.");
  }
}

function closeProofModal() {
  document.querySelector("#proofModal").hidden = true;
  document.querySelector("#proofFullImage").removeAttribute("src");
  document.querySelector("#downloadProofButton").removeAttribute("href");
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Foto tidak dapat dibaca."));
    reader.readAsDataURL(file);
  });
}

async function compressProofImage(file) {
  const allowedTypes = ["image/jpeg", "image/png", "image/webp"];
  if (!allowedTypes.includes(file.type)) throw new Error("Pilih foto berformat JPG, PNG, atau WebP.");
  if (file.size > 12 * 1024 * 1024) throw new Error("Ukuran foto maksimal 12 MB.");

  const image = await createImageBitmap(file);
  const maxDimension = 1280;
  const scale = Math.min(1, maxDimension / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext("2d");
  if (!context) {
    image.close();
    throw new Error("Foto tidak dapat diproses di browser ini.");
  }
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();

  for (const quality of [0.82, 0.72, 0.62, 0.52]) {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (blob && blob.size <= 450 * 1024) return fileToDataUrl(blob);
  }
  throw new Error("Foto masih terlalu besar setelah dikompres. Pilih foto yang lebih kecil.");
}

function exportCsv(includeAll = false) {
  const records = includeAll ? students : getVisibleStudents();
  const escapeCsv = (value) => `"${String(value ?? "").replace(/"/g, '""')}"`;
  const rows = [
    ["ID Siswa", "Nama", "No. Telepon", "Program Kursus", "Biaya per Bulan", "Jatuh Tempo", "Status Pembayaran"],
    ...records.map((student) => [student.id, student.name, student.phone, student.course, student.fee, student.dueDate, student.status === "paid" ? "Sudah bayar" : "Belum bayar"])
  ];
  if (includeAll) {
    const financialReport = getFinancialReport();
    rows.push(
      [],
      ["Ringkasan keuangan"],
      ["Pendapatan tercatat (Rp)", financialReport.revenue],
      ["Total pengeluaran (Rp)", financialReport.expenseTotal],
      ["Saldo bersih (Rp)", financialReport.netBalance],
      [],
      ["Tanggal pengeluaran", "Kategori", "Jumlah (Rp)", "Metode pembayaran", "Catatan"],
      ...expenses.map((expense) => [
        expense.expense_date || "",
        expense.category,
        Number(expense.amount) || 0,
        expense.payment_method,
        expense.notes || ""
      ])
    );
  }
  const csv = `\uFEFF${rows.map((row) => row.map(escapeCsv).join(",")).join("\r\n")}`;
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `data-siswa-admin-kursusku-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
  showToast(includeAll
    ? `Laporan berisi ${records.length} siswa dan ${expenses.length} pengeluaran berhasil diekspor.`
    : `${records.length} data siswa berhasil diekspor.`);
}

function xmlEscape(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;"
  })[character]).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
}

function excelColumn(index) {
  let column = "";
  let value = index + 1;
  while (value > 0) {
    const remainder = (value - 1) % 26;
    column = String.fromCharCode(65 + remainder) + column;
    value = Math.floor((value - 1) / 26);
  }
  return column;
}

function worksheetXml(rows) {
  const content = rows.map((row, rowIndex) => {
    const cells = row.map((value, columnIndex) => {
      const reference = `${excelColumn(columnIndex)}${rowIndex + 1}`;
      if (typeof value === "number" && Number.isFinite(value)) {
        return `<c r="${reference}"><v>${value}</v></c>`;
      }
      return `<c r="${reference}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
    }).join("");
    return `<row r="${rowIndex + 1}">${cells}</row>`;
  }).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${content}</sheetData></worksheet>`;
}

function crc32(bytes) {
  let crc = 0xFFFFFFFF;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ ((crc & 1) ? 0xEDB88320 : 0);
    }
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function createZip(files) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2);
  const dosDate = ((Math.max(1980, now.getFullYear()) - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();

  files.forEach(([name, text]) => {
    const filename = encoder.encode(name);
    const data = encoder.encode(text);
    const checksum = crc32(data);
    const localHeader = new Uint8Array(30 + filename.length);
    const localView = new DataView(localHeader.buffer);
    localView.setUint32(0, 0x04034B50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0x0800, true);
    localView.setUint16(8, 0, true);
    localView.setUint16(10, dosTime, true);
    localView.setUint16(12, dosDate, true);
    localView.setUint32(14, checksum, true);
    localView.setUint32(18, data.length, true);
    localView.setUint32(22, data.length, true);
    localView.setUint16(26, filename.length, true);
    localHeader.set(filename, 30);
    localParts.push(localHeader, data);

    const centralHeader = new Uint8Array(46 + filename.length);
    const centralView = new DataView(centralHeader.buffer);
    centralView.setUint32(0, 0x02014B50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, 0x0800, true);
    centralView.setUint16(10, 0, true);
    centralView.setUint16(12, dosTime, true);
    centralView.setUint16(14, dosDate, true);
    centralView.setUint32(16, checksum, true);
    centralView.setUint32(20, data.length, true);
    centralView.setUint32(24, data.length, true);
    centralView.setUint16(28, filename.length, true);
    centralView.setUint32(42, offset, true);
    centralHeader.set(filename, 46);
    centralParts.push(centralHeader);
    offset += localHeader.length + data.length;
  });

  const centralSize = centralParts.reduce((size, part) => size + part.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054B50, true);
  endView.setUint16(8, files.length, true);
  endView.setUint16(10, files.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);
  return new Blob([...localParts, ...centralParts, end], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  });
}

function exportExcel() {
  const { paidStudents: paid, transactions, revenue, expenseTotal, netBalance } = getFinancialReport();
  const unpaid = students.length - paid.length;
  const paymentRows = transactions.map((payment) => ({
    student: payment.student,
    payment
  }));
  const courseCounts = students.reduce((counts, student) => {
    counts[student.course] = (counts[student.course] || 0) + 1;
    return counts;
  }, {});
  const reportRows = [
    ["Laporan kursus — Brilliant English Education"],
    ["Tanggal laporan", new Date().toLocaleDateString("id-ID")],
    [],
    ["Ringkasan", "Jumlah"],
    ["Total siswa", students.length],
    ["Sudah membayar", paid.length],
    ["Belum membayar", unpaid],
    ["Pendapatan diterima (Rp)", revenue],
    ["Total pengeluaran (Rp)", expenseTotal],
    ["Saldo bersih (Rp)", netBalance],
    [],
    ["Program kursus", "Jumlah siswa"],
    ...Object.entries(courseCounts).sort((a, b) => b[1] - a[1])
  ];
  const studentRows = [
    ["ID Siswa", "Nama", "No. Telepon", "Program Kursus", "Biaya per Bulan (Rp)", "Jatuh Tempo", "Status Pembayaran", "Tanggal Pembayaran", "Bukti Pembayaran"],
    ...students.map((student) => [
      student.id,
      student.name,
      student.phone || "",
      student.course,
      Number(student.fee) || 0,
      student.dueDate || "",
      student.status === "paid" ? "Sudah bayar" : "Belum bayar",
      student.payment?.date || "",
      student.payment?.proof ? "Tersedia" : "Tidak ada"
    ])
  ];
  const historyRows = [
    ["Tanggal Pembayaran", "ID Siswa", "Nama", "Program Kursus", "Jumlah (Rp)", "Bukti Pembayaran"],
    ...paymentRows.map(({ student, payment }) => [
      payment.date,
      student.id,
      student.name,
      student.course,
      Number(payment.amount) || Number(student.fee) || 0,
      payment.proof ? "Tersedia" : "Tidak ada"
    ])
  ];
  const expenseRows = [
    ["Tanggal Pengeluaran", "Kategori", "Jumlah (Rp)", "Metode Pembayaran", "Catatan"],
    ...expenses.map((expense) => [
      expense.expense_date || "",
      expense.category,
      Number(expense.amount) || 0,
      expense.payment_method,
      expense.notes || ""
    ])
  ];
  const files = [
    ["[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet4.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`],
    ["_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Ringkasan" sheetId="1" r:id="rId1"/><sheet name="Data Siswa" sheetId="2" r:id="rId2"/><sheet name="Riwayat Pembayaran" sheetId="3" r:id="rId3"/><sheet name="Pengeluaran" sheetId="4" r:id="rId4"/></sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet4.xml"/></Relationships>`],
    ["xl/worksheets/sheet1.xml", worksheetXml(reportRows)],
    ["xl/worksheets/sheet2.xml", worksheetXml(studentRows)],
    ["xl/worksheets/sheet3.xml", worksheetXml(historyRows)],
    ["xl/worksheets/sheet4.xml", worksheetXml(expenseRows)]
  ];
  const blob = createZip(files);
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `laporan-admin-kursusku-${new Date().toISOString().slice(0, 10)}.xlsx`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`Laporan Excel berhasil dibuat untuk ${students.length} siswa dan ${expenses.length} pengeluaran.`);
}

document.querySelector("#addStudentButton").addEventListener("click", () => openModal());
document.querySelector("#addInventoryButton").addEventListener("click", () => openInventoryModal());
document.querySelector("#addExpenseButton").addEventListener("click", () => openExpenseModal());
document.querySelectorAll("[data-close-inventory]").forEach((button) => button.addEventListener("click", closeInventoryModal));
document.querySelectorAll("[data-close-expense]").forEach((button) => button.addEventListener("click", closeExpenseModal));
document.querySelector("#inventoryModal").addEventListener("click", (event) => {
  if (event.target.id === "inventoryModal") closeInventoryModal();
});
document.querySelector("#expenseModal").addEventListener("click", (event) => {
  if (event.target.id === "expenseModal") closeExpenseModal();
});
document.querySelector("#inventoryAttachmentFile").addEventListener("change", (event) => {
  const [file] = event.target.files;
  if (!file) return;
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    event.target.value = "";
    showToast("Pilih foto berformat JPG, PNG, atau WebP.");
    return;
  }
  if (inventoryAttachmentPreviewUrl) URL.revokeObjectURL(inventoryAttachmentPreviewUrl);
  inventoryAttachmentPreviewUrl = URL.createObjectURL(file);
  removeInventoryAttachment = false;
  document.querySelector("#inventoryAttachmentPreviewImage").src = inventoryAttachmentPreviewUrl;
  document.querySelector("#inventoryAttachmentPreview").hidden = false;
});
document.querySelector("#expenseAttachmentFile").addEventListener("change", (event) => {
  const [file] = event.target.files;
  if (!file) return;
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    event.target.value = "";
    showToast("Pilih foto berformat JPG, PNG, atau WebP.");
    return;
  }
  if (expenseAttachmentPreviewUrl) URL.revokeObjectURL(expenseAttachmentPreviewUrl);
  expenseAttachmentPreviewUrl = URL.createObjectURL(file);
  removeExpenseAttachment = false;
  document.querySelector("#expenseAttachmentPreviewImage").src = expenseAttachmentPreviewUrl;
  document.querySelector("#expenseAttachmentPreview").hidden = false;
});
document.querySelector("#removeInventoryAttachmentButton").addEventListener("click", () => {
  const fileInput = document.querySelector("#inventoryAttachmentFile");
  if (fileInput.files.length) {
    fileInput.value = "";
    if (inventoryAttachmentPreviewUrl) URL.revokeObjectURL(inventoryAttachmentPreviewUrl);
    inventoryAttachmentPreviewUrl = null;
    document.querySelector("#inventoryAttachmentPreviewImage").removeAttribute("src");
    if (inventoryAttachmentPath && !removeInventoryAttachment) {
      showExistingBusinessAttachment("inventory", inventoryAttachmentPath);
      return;
    }
  } else if (inventoryAttachmentPath) {
    removeInventoryAttachment = true;
  }
  document.querySelector("#inventoryAttachmentPreview").hidden = true;
});
document.querySelector("#removeExpenseAttachmentButton").addEventListener("click", () => {
  const fileInput = document.querySelector("#expenseAttachmentFile");
  if (fileInput.files.length) {
    fileInput.value = "";
    if (expenseAttachmentPreviewUrl) URL.revokeObjectURL(expenseAttachmentPreviewUrl);
    expenseAttachmentPreviewUrl = null;
    document.querySelector("#expenseAttachmentPreviewImage").removeAttribute("src");
    if (expenseAttachmentPath && !removeExpenseAttachment) {
      showExistingBusinessAttachment("expense", expenseAttachmentPath);
      return;
    }
  } else if (expenseAttachmentPath) {
    removeExpenseAttachment = true;
  }
  document.querySelector("#expenseAttachmentPreview").hidden = true;
});
document.querySelector("#inventoryForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  if (!form.reportValidity()) return;
  const id = document.querySelector("#inventoryId").value;
  const saveButton = document.querySelector("#saveInventoryButton");
  const record = {
    name: document.querySelector("#inventoryName").value.trim(),
    quantity: Number(document.querySelector("#inventoryQuantity").value),
    item_condition: document.querySelector("#inventoryCondition").value,
    location: document.querySelector("#inventoryLocation").value.trim(),
    purchase_date: document.querySelector("#inventoryPurchaseDate").value || null,
    notes: document.querySelector("#inventoryNotes").value.trim(),
    updated_at: new Date().toISOString(),
    updated_by: currentUser.id
  };
  if (!id) record.created_by = currentUser.id;
  const previousAttachmentPath = inventoryAttachmentPath;
  const attachmentFile = document.querySelector("#inventoryAttachmentFile").files[0];
  let uploadedAttachmentPath = null;
  let saved = false;
  let oldAttachmentCleanupFailed = false;
  saveButton.disabled = true;
  try {
    if (attachmentFile) uploadedAttachmentPath = await uploadBusinessAttachment("inventory", attachmentFile);
    record.attachment_path = uploadedAttachmentPath || (removeInventoryAttachment ? null : previousAttachmentPath);
    const result = id
      ? await supabaseClient.from("inventory_items").update(record).eq("id", id).select("id").maybeSingle()
      : await supabaseClient.from("inventory_items").insert(record);
    if (result.error) throw result.error;
    if (id && !result.data) throw new Error("Perubahan tidak diterapkan. Barang mungkin sudah dihapus atau akun Anda tidak memiliki izin.");
    saved = true;
    if (previousAttachmentPath && previousAttachmentPath !== record.attachment_path) {
      try {
        await removeBusinessAttachment(previousAttachmentPath);
      } catch (error) {
        oldAttachmentCleanupFailed = true;
        console.error("Foto inventaris lama tidak dapat dibersihkan.", error);
      }
    }
    await loadCloudData();
    closeInventoryModal();
    showToast(oldAttachmentCleanupFailed
      ? "Inventaris disimpan, tetapi foto lama gagal dibersihkan."
      : id ? "Inventaris berhasil diperbarui." : "Barang berhasil ditambahkan.");
  } catch (error) {
    if (uploadedAttachmentPath && !saved) {
      try {
        await removeBusinessAttachment(uploadedAttachmentPath);
      } catch (cleanupError) {
        console.error("Foto lampiran baru gagal dibersihkan setelah penyimpanan inventaris gagal.", cleanupError);
      }
    }
    showApplicationError(error, "Inventaris tidak dapat disimpan. Pastikan SQL setup terbaru sudah dijalankan di Supabase.");
  } finally {
    saveButton.disabled = false;
  }
});
document.querySelector("#inventorySearch").addEventListener("input", renderInventoryRows);
document.querySelector("#inventoryRows").addEventListener("click", async (event) => {
  const button = event.target.closest("[data-inventory-action]");
  if (!button) return;
  event.stopPropagation();
  const { inventoryAction: action, id } = button.dataset;
  const item = inventoryItems.find((candidate) => candidate.id === id);
  if (!item) return;
  if (action === "menu") {
    menuInventoryId = menuInventoryId === id ? null : id;
    renderInventoryRows();
    return;
  }
  if (action === "edit") {
    menuInventoryId = null;
    openInventoryModal(item);
    renderInventoryRows();
    return;
  }
  if (action === "attachment") {
    menuInventoryId = null;
    renderInventoryRows();
    await openBusinessAttachment(item.attachment_path, "Foto barang / bukti pembelian", `bukti-inventaris-${item.name}.jpg`);
    return;
  }
  if (action === "delete" && window.confirm(`Hapus barang inventaris ${item.name}?`)) {
    try {
      const { data, error } = await supabaseClient.from("inventory_items").delete().eq("id", id).select("id").maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("Barang tidak terhapus. Barang mungkin sudah dihapus atau akun Anda tidak memiliki izin.");
      let cleanupFailed = false;
      if (item.attachment_path) {
        try {
          await removeBusinessAttachment(item.attachment_path);
        } catch (removeError) {
          cleanupFailed = true;
          console.error("Foto inventaris tidak dapat dibersihkan setelah barang dihapus.", removeError);
        }
      }
      menuInventoryId = null;
      await loadCloudData();
      showToast(cleanupFailed
        ? "Barang dihapus, tetapi foto lampiran gagal dibersihkan."
        : "Barang inventaris berhasil dihapus.");
    } catch (error) {
      showApplicationError(error, "Barang inventaris tidak dapat dihapus.");
    }
  }
});
document.querySelector("#expenseForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  if (!form.reportValidity()) return;
  const id = document.querySelector("#expenseId").value;
  const saveButton = document.querySelector("#saveExpenseButton");
  const record = {
    category: document.querySelector("#expenseCategory").value,
    amount: Number(document.querySelector("#expenseAmount").value),
    expense_date: document.querySelector("#expenseDate").value,
    payment_method: document.querySelector("#expenseMethod").value,
    notes: document.querySelector("#expenseNotes").value.trim(),
    updated_at: new Date().toISOString(),
    updated_by: currentUser.id
  };
  if (!id) record.created_by = currentUser.id;
  const previousAttachmentPath = expenseAttachmentPath;
  const attachmentFile = document.querySelector("#expenseAttachmentFile").files[0];
  let uploadedAttachmentPath = null;
  let saved = false;
  let oldAttachmentCleanupFailed = false;
  saveButton.disabled = true;
  try {
    if (attachmentFile) uploadedAttachmentPath = await uploadBusinessAttachment("expenses", attachmentFile);
    record.attachment_path = uploadedAttachmentPath || (removeExpenseAttachment ? null : previousAttachmentPath);
    const result = id
      ? await supabaseClient.from("company_expenses").update(record).eq("id", id).select("id").maybeSingle()
      : await supabaseClient.from("company_expenses").insert(record);
    if (result.error) throw result.error;
    if (id && !result.data) throw new Error("Perubahan tidak diterapkan. Pengeluaran mungkin sudah dihapus atau akun Anda tidak memiliki izin.");
    saved = true;
    if (previousAttachmentPath && previousAttachmentPath !== record.attachment_path) {
      try {
        await removeBusinessAttachment(previousAttachmentPath);
      } catch (error) {
        oldAttachmentCleanupFailed = true;
        console.error("Foto pengeluaran lama tidak dapat dibersihkan.", error);
      }
    }
    await loadCloudData();
    closeExpenseModal();
    showToast(oldAttachmentCleanupFailed
      ? "Pengeluaran disimpan, tetapi foto lama gagal dibersihkan."
      : id ? "Pengeluaran berhasil diperbarui." : "Pengeluaran berhasil dicatat.");
  } catch (error) {
    if (uploadedAttachmentPath && !saved) {
      try {
        await removeBusinessAttachment(uploadedAttachmentPath);
      } catch (cleanupError) {
        console.error("Foto lampiran baru gagal dibersihkan setelah penyimpanan pengeluaran gagal.", cleanupError);
      }
    }
    showApplicationError(error, "Pengeluaran tidak dapat disimpan. Pastikan SQL setup terbaru sudah dijalankan di Supabase.");
  } finally {
    saveButton.disabled = false;
  }
});
document.querySelector("#expenseSearch").addEventListener("input", renderExpenseRows);
document.querySelector("#expenseRows").addEventListener("click", async (event) => {
  const button = event.target.closest("[data-expense-action]");
  if (!button) return;
  event.stopPropagation();
  const { expenseAction: action, id } = button.dataset;
  const item = expenses.find((candidate) => candidate.id === id);
  if (!item) return;
  if (action === "menu") {
    menuExpenseId = menuExpenseId === id ? null : id;
    renderExpenseRows();
    return;
  }
  if (action === "edit") {
    menuExpenseId = null;
    openExpenseModal(item);
    renderExpenseRows();
    return;
  }
  if (action === "attachment") {
    menuExpenseId = null;
    renderExpenseRows();
    await openBusinessAttachment(item.attachment_path, "Foto bukti pengeluaran", `bukti-pengeluaran-${item.category}.jpg`);
    return;
  }
  if (action === "delete" && window.confirm(`Hapus pengeluaran ${item.category} sebesar ${formatCurrency(Number(item.amount) || 0)}?`)) {
    try {
      const { data, error } = await supabaseClient.from("company_expenses").delete().eq("id", id).select("id").maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("Pengeluaran tidak terhapus. Transaksi mungkin sudah dihapus atau akun Anda tidak memiliki izin.");
      let cleanupFailed = false;
      if (item.attachment_path) {
        try {
          await removeBusinessAttachment(item.attachment_path);
        } catch (removeError) {
          cleanupFailed = true;
          console.error("Foto pengeluaran tidak dapat dibersihkan setelah transaksi dihapus.", removeError);
        }
      }
      menuExpenseId = null;
      await loadCloudData();
      showToast(cleanupFailed
        ? "Pengeluaran dihapus, tetapi foto lampiran gagal dibersihkan."
        : "Pengeluaran berhasil dihapus.");
    } catch (error) {
      showApplicationError(error, "Pengeluaran tidak dapat dihapus.");
    }
  }
});
document.querySelectorAll("[data-close-modal]").forEach((button) => button.addEventListener("click", closeModal));
document.querySelectorAll("[data-close-payment]").forEach((button) => button.addEventListener("click", closePaymentModal));
document.querySelectorAll("[data-close-proof]").forEach((button) => button.addEventListener("click", closeProofModal));
elements.modal.addEventListener("click", (event) => {
  if (event.target === elements.modal) closeModal();
});
document.querySelector("#paymentModal").addEventListener("click", (event) => {
  if (event.target.id === "paymentModal") closePaymentModal();
});
document.querySelector("#proofModal").addEventListener("click", (event) => {
  if (event.target.id === "proofModal") closeProofModal();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    closeModal();
    closeInventoryModal();
    closeExpenseModal();
    closePaymentModal();
    closeProofModal();
    menuStudentId = null;
    renderRows();
  }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    elements.globalSearch.focus();
  }
});

elements.form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!elements.form.reportValidity()) return;
  const id = document.querySelector("#studentId").value;
  const existingStudent = students.find((student) => student.id === id);
  const saveButton = document.querySelector("#saveStudentButton");
  saveButton.disabled = true;
  try {
    const status = document.querySelector("#studentStatus").value;
    const record = {
      id: id || crypto.randomUUID(),
      name: document.querySelector("#studentName").value.trim(),
      phone: document.querySelector("#studentPhone").value.trim(),
      course: document.querySelector("#studentCourse").value,
      fee: Number(document.querySelector("#studentFee").value),
      due_date: document.querySelector("#studentDue").value || null,
      status: status === "paid" && existingStudent?.status !== "paid" ? "unpaid" : status,
      updated_by: currentUser.id
    };
    if (!id) record.created_by = currentUser.id;
    if (id) {
      const { error } = await supabaseClient.from("students").update(record).eq("id", id);
      if (error) throw error;
    } else {
      const file = document.querySelector("#studentProofFile").files[0];
      const proofData = file ? await compressProofImage(file) : null;
      const proofPath = await uploadPaymentProof(record.id, proofData);
      try {
        const { error } = await supabaseClient.rpc("create_course_student", {
          p_id: record.id,
          p_name: record.name,
          p_phone: record.phone,
          p_course: record.course,
          p_fee: record.fee,
          p_due_date: record.due_date,
          p_status: status,
          p_paid_at: status === "paid" ? document.querySelector("#studentPaymentDate").value : null,
          p_proof_path: status === "paid" ? proofPath : null
        });
        if (error) throw error;
      } catch (error) {
        if (proofPath) await supabaseClient.storage.from(PROOF_BUCKET).remove([proofPath]);
        throw error;
      }
    }

    if (id && status === "paid" && existingStudent?.status !== "paid") {
      const file = document.querySelector("#studentProofFile").files[0];
      const proofData = file ? await compressProofImage(file) : null;
      const proofPath = await uploadPaymentProof(record.id, proofData);
      try {
        await addPaymentToCloud({ id: record.id, fee: record.fee }, document.querySelector("#studentPaymentDate").value, proofPath);
      } catch (error) {
        if (proofPath) await supabaseClient.storage.from(PROOF_BUCKET).remove([proofPath]);
        throw error;
      }
    } else if (id && status === "paid" && existingStudent?.payment?.id) {
      const file = document.querySelector("#studentProofFile").files[0];
      const newDate = document.querySelector("#studentPaymentDate").value || null;
      const dateChanged = newDate !== (existingStudent.payment.date || null);
      if (file || removeExistingStudentProof || dateChanged) {
        const proofData = file ? await compressProofImage(file) : null;
        const proofPath = file ? await uploadPaymentProof(record.id, proofData) : null;
        const updatedPath = file ? proofPath : (removeExistingStudentProof ? null : existingStudent.payment.proof);
        const { error } = await supabaseClient.from("payments")
          .update({ paid_at: newDate, proof_path: updatedPath })
          .eq("id", existingStudent.payment.id);
        if (error) {
          if (proofPath) await supabaseClient.storage.from(PROOF_BUCKET).remove([proofPath]);
          throw error;
        }
        if (file && existingStudent.payment.proof) {
          const { error: removeError } = await supabaseClient.storage.from(PROOF_BUCKET).remove([existingStudent.payment.proof]);
          if (removeError) console.error("Bukti pembayaran lama tidak dapat dibersihkan.", removeError);
        }
        if (removeExistingStudentProof && existingStudent.payment.proof) {
          const { error: removeError } = await supabaseClient.storage.from(PROOF_BUCKET).remove([existingStudent.payment.proof]);
          if (removeError) console.error("Bukti pembayaran lama tidak dapat dibersihkan.", removeError);
        }
      }
    }
    await loadCloudData();
    closeModal();
    showToast(id ? "Data siswa berhasil diperbarui." : "Siswa baru berhasil ditambahkan.");
  } catch (error) {
    showApplicationError(error, "Data siswa tidak dapat disimpan.");
    try { await loadCloudData(); } catch (reloadError) { console.error("Data siswa tidak dapat diperbarui.", reloadError); }
  } finally {
    saveButton.disabled = false;
  }
});

document.querySelector("#studentStatus").addEventListener("change", updateStudentPaymentFields);
document.querySelector("#studentCourse").addEventListener("change", (event) => {
  const fee = schoolFees[event.currentTarget.value];
  if (fee) document.querySelector("#studentFee").value = fee;
});
document.querySelector("#studentProofFile").addEventListener("change", (event) => {
  const [file] = event.target.files;
  if (studentProofPreviewUrl) URL.revokeObjectURL(studentProofPreviewUrl);
  studentProofPreviewUrl = null;
  if (!file) {
    const existing = students.find((student) => student.id === document.querySelector("#studentId").value);
    if (!removeExistingStudentProof && existing?.payment?.proof) showStudentProofPreview(existing.payment.proof);
    else document.querySelector("#studentProofPreview").hidden = true;
    return;
  }
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    event.target.value = "";
    showToast("Pilih foto berformat JPG, PNG, atau WebP.");
    return;
  }
  removeExistingStudentProof = false;
  studentProofPreviewUrl = URL.createObjectURL(file);
  showStudentProofPreview(studentProofPreviewUrl);
});

document.querySelector("#removeStudentProofButton").addEventListener("click", () => {
  removeExistingStudentProof = true;
  clearStudentProofPreview();
});

document.querySelector("#paymentProofFile").addEventListener("change", (event) => {
  const [file] = event.target.files;
  document.querySelector("#proofPreview").hidden = true;
  if (proofPreviewUrl) URL.revokeObjectURL(proofPreviewUrl);
  proofPreviewUrl = null;
  if (!file) return;
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    event.target.value = "";
    showToast("Pilih foto berformat JPG, PNG, atau WebP.");
    return;
  }
  proofPreviewUrl = URL.createObjectURL(file);
  document.querySelector("#proofPreviewImage").src = proofPreviewUrl;
  document.querySelector("#proofPreview").hidden = false;
});

document.querySelector("#removeProofButton").addEventListener("click", () => {
  document.querySelector("#paymentProofFile").value = "";
  document.querySelector("#proofPreview").hidden = true;
  document.querySelector("#proofPreviewImage").removeAttribute("src");
  if (proofPreviewUrl) URL.revokeObjectURL(proofPreviewUrl);
  proofPreviewUrl = null;
});

document.querySelector("#paymentForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  if (!form.reportValidity()) return;
  const studentId = document.querySelector("#paymentStudentId").value;
  const student = students.find((item) => item.id === studentId);
  if (!student) {
    showToast("Data siswa tidak ditemukan. Silakan coba lagi.");
    closePaymentModal();
    return;
  }
  const saveButton = document.querySelector("#savePaymentButton");
  saveButton.disabled = true;
  try {
    const file = document.querySelector("#paymentProofFile").files[0];
    const proofData = file ? await compressProofImage(file) : null;
    const proofPath = await uploadPaymentProof(student.id, proofData);
    try {
      await addPaymentToCloud(student, document.querySelector("#paymentDate").value, proofPath);
    } catch (error) {
      if (proofPath) await supabaseClient.storage.from(PROOF_BUCKET).remove([proofPath]);
      throw error;
    }
    await loadCloudData();
    closePaymentModal();
    menuStudentId = null;
    showToast(proofPath ? "Pembayaran dan foto bukti berhasil disimpan." : "Pembayaran berhasil dicatat.");
  } catch (error) {
    showApplicationError(error, "Pembayaran tidak dapat disimpan.");
    try { await loadCloudData(); } catch (reloadError) { console.error("Data pembayaran tidak dapat diperbarui.", reloadError); }
  } finally {
    saveButton.disabled = false;
  }
});

document.querySelectorAll(".filter-tab").forEach((button) => button.addEventListener("click", () => setFilter(button.dataset.filter)));
elements.globalSearch.addEventListener("input", renderRows);
elements.tableSearch.addEventListener("input", renderRows);
document.querySelector("#chartRangePreset").addEventListener("change", updateChartFilters);
document.querySelector("#chartYear").addEventListener("change", renderChart);
document.querySelector("#chartStartDate").addEventListener("change", renderChart);
document.querySelector("#chartEndDate").addEventListener("change", renderChart);
document.querySelector("#exportButton").addEventListener("click", exportCsv);
document.querySelector("#exportExcelButton").addEventListener("click", exportExcel);

elements.rows.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const { action, id } = button.dataset;
  const student = students.find((item) => item.id === id);
  if (!student) return;
  if (action === "menu") {
    menuStudentId = menuStudentId === id ? null : id;
    renderRows();
    return;
  }
  if (action === "edit") {
    menuStudentId = null;
    openModal(student);
    renderRows();
    return;
  }
  if (action === "payment") {
    menuStudentId = null;
    renderRows();
    openPaymentModal(student);
    return;
  }
  if (action === "proof") {
    menuStudentId = null;
    renderRows();
    openProofModal(student);
    return;
  }
  if (action === "toggle-payment") {
    const nextStatus = student.status === "paid" ? "unpaid" : "paid";
    if (nextStatus === "paid") {
      openPaymentModal(student);
      return;
    }
    try {
      const { error } = await supabaseClient.from("students")
        .update({ status: "unpaid", updated_by: currentUser.id })
        .eq("id", student.id);
      if (error) throw error;
      menuStudentId = null;
      await loadCloudData();
      showToast("Status pembayaran diperbarui.");
    } catch (error) {
      showApplicationError(error, "Status pembayaran tidak dapat diperbarui.");
    }
    return;
  }
  if (action === "delete") {
    if (!window.confirm(`Hapus data siswa ${student.name}?`)) return;
    try {
      const { data: payments, error: paymentError } = await supabaseClient
        .from("payments").select("proof_path").eq("student_id", id);
      if (paymentError) throw paymentError;
      const { error } = await supabaseClient.from("students").delete().eq("id", id);
      if (error) throw error;
      const proofPaths = payments.map((payment) => payment.proof_path).filter(Boolean);
      let cleanupFailed = false;
      if (proofPaths.length) {
        const { error: removeError } = await supabaseClient.storage.from(PROOF_BUCKET).remove(proofPaths);
        if (removeError) {
          cleanupFailed = true;
          console.error("Beberapa foto bukti tidak dapat dibersihkan setelah siswa dihapus.", removeError);
        }
      }
      menuStudentId = null;
      await loadCloudData();
      showToast(cleanupFailed
        ? "Siswa dihapus, tetapi beberapa foto bukti gagal dibersihkan."
        : "Data siswa berhasil dihapus.");
    } catch (error) {
      showApplicationError(error, "Data siswa tidak dapat dihapus.");
    }
  }
});

document.addEventListener("click", (event) => {
  if (!event.target.closest(".row-actions") && menuStudentId) {
    menuStudentId = null;
    renderRows();
  }
  if (!event.target.closest("#inventoryRows .row-actions") && menuInventoryId) {
    menuInventoryId = null;
    renderInventoryRows();
  }
  if (!event.target.closest("#expenseRows .row-actions") && menuExpenseId) {
    menuExpenseId = null;
    renderExpenseRows();
  }
});

document.querySelectorAll(".nav-link").forEach((link) => link.addEventListener("click", (event) => {
  event.preventDefault();
  setView(link.dataset.view);
  document.querySelector("#sidebar").classList.remove("open");
}));
document.querySelectorAll("[data-view-link]").forEach((link) => link.addEventListener("click", () => setView(link.dataset.viewLink)));
document.querySelector("#mobileMenu").addEventListener("click", () => document.querySelector("#sidebar").classList.toggle("open"));
document.querySelector("#refreshActivityButton").addEventListener("click", loadActivityLogs);
document.querySelector("#paymentSearch").addEventListener("input", renderPaymentRows);
document.querySelector("#paymentRows").addEventListener("click", async (event) => {
  const button = event.target.closest("[data-payment-proof], [data-payment-proof-path]");
  if (!button) return;
  const transactions = getPaymentTransactions();
  const payment = button.dataset.paymentProof
    ? transactions.find((candidate) => candidate.id === button.dataset.paymentProof)
    : transactions.find((candidate) => candidate.student.id === button.dataset.studentId
      && candidate.proof === button.dataset.paymentProofPath);
  if (!payment) return;
  await openPaymentProof(payment, payment.student, button.dataset.paymentProofPath || payment.proof);
});
document.querySelector("#reportExportButton").addEventListener("click", () => exportCsv(true));
document.querySelector("#reportExportExcelButton").addEventListener("click", exportExcel);
document.querySelector("#forgotPasswordButton").addEventListener("click", async () => {
  const emailInput = document.querySelector("#loginEmail");
  if (!emailInput.value.trim().includes("@")) {
    document.querySelector("#loginHelp").textContent = "Hubungi superadmin untuk mengatur ulang kata sandi akun username.";
    return;
  }
  const button = document.querySelector("#forgotPasswordButton");
  button.disabled = true;
  showLoginError("");
  try {
    const redirectTo = `${window.location.origin}${window.location.pathname}`;
    const { error } = await supabaseClient.auth.resetPasswordForEmail(emailInput.value.trim(), { redirectTo });
    if (error) throw error;
    document.querySelector("#loginHelp").textContent = "Jika email terdaftar, tautan untuk mengatur ulang kata sandi akan dikirim. Periksa kotak masuk dan folder spam.";
  } catch (error) {
    console.error("Permintaan reset kata sandi gagal.", error);
    showLoginError("Tautan reset tidak dapat dikirim. Periksa koneksi, email, dan pengaturan Redirect URLs Supabase.");
  } finally {
    button.disabled = false;
  }
});
elements.loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!supabaseClient) return;
  const button = document.querySelector("#loginButton");
  button.disabled = true;
  showLoginError("");
  try {
    const loginIdentifier = document.querySelector("#loginEmail")?.value.trim();
    const password = document.querySelector("#loginPassword")?.value;
    if (!loginIdentifier || !password) {
      showLoginError("Masukkan username atau email dan kata sandi.");
      return;
    }
    if (loginIdentifier.includes("@")) {
      const { error } = await supabaseClient.auth.signInWithPassword({
        email: loginIdentifier,
        password
      });
      if (error) showLoginError("Username/email atau kata sandi salah, atau akun belum aktif.");
    } else {
      const { session } = await callUsernameAdminFunction({
        action: "login",
        username: loginIdentifier,
        password
      });
      if (!session) throw new Error("Username atau kata sandi salah.");
      const { error } = await supabaseClient.auth.setSession(session);
      if (error) throw error;
    }
  } catch (error) {
    console.error("Login Supabase gagal.", error);
    showLoginError(error.message === "Username atau kata sandi salah."
      ? error.message
      : "Username/email atau kata sandi salah, atau layanan login belum disiapkan.");
  } finally {
    button.disabled = false;
  }
});
document.querySelector("#adminCreateForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  if (!form.reportValidity()) return;
  const button = document.querySelector("#createAdminButton");
  button.disabled = true;
  try {
    await callUsernameAdminFunction({
      action: "create",
      username: document.querySelector("#newAdminUsername").value.trim().toLowerCase(),
      password: document.querySelector("#newAdminPassword").value
    });
    form.reset();
    showToast("Admin berhasil dibuat. Berikan username dan kata sandi awal secara pribadi.");
    await loadAdminUsers();
  } catch (error) {
    showApplicationError(error, "Akun admin tidak dapat dibuat.");
  } finally {
    button.disabled = false;
  }
});
document.querySelector("#adminRows").addEventListener("submit", async (event) => {
  const form = event.target.closest("[data-admin-username-form]");
  if (!form) return;
  event.preventDefault();
  if (!form.reportValidity()) return;
  const button = form.querySelector("button");
  button.disabled = true;
  try {
    await callUsernameAdminFunction({
      action: "set_username",
      user_id: form.dataset.userId,
      username: form.querySelector("input").value.trim().toLowerCase()
    });
    showToast("Username berhasil disimpan.");
    await loadAdminUsers();
  } catch (error) {
    showApplicationError(error, "Username tidak dapat disimpan.");
  } finally {
    button.disabled = false;
  }
});
document.querySelector("#adminRows").addEventListener("click", async (event) => {
  const deleteButton = event.target.closest("[data-delete-admin]");
  if (deleteButton) {
    const userId = deleteButton.dataset.deleteAdmin;
    const row = deleteButton.closest("tr");
    const username = row?.querySelector(".admin-username-form input")?.value || "admin ini";
    if (!window.confirm(`Hapus akun ${username} secara permanen? Data kursus tetap disimpan, tetapi nama admin ini tidak lagi ditampilkan pada riwayat aktivitas.`)) return;
    deleteButton.disabled = true;
    try {
      await callUsernameAdminFunction({ action: "delete", user_id: userId });
      showToast(`Akun ${username} berhasil dihapus.`);
      await loadAdminUsers();
    } catch (error) {
      showApplicationError(error, "Akun admin tidak dapat dihapus.");
    } finally {
      deleteButton.disabled = false;
    }
    return;
  }

  const resetButton = event.target.closest("[data-reset-admin]");
  if (!resetButton) return;
  adminPasswordTargetId = resetButton.dataset.resetAdmin;
  document.querySelector("#adminPasswordForm").reset();
  document.querySelector("#adminPasswordError").hidden = true;
  document.querySelector("#adminPasswordModal").hidden = false;
  document.querySelector("#resetAdminPassword").focus();
});
document.querySelector("#cancelAdminPassword").addEventListener("click", () => {
  document.querySelector("#adminPasswordModal").hidden = true;
  adminPasswordTargetId = null;
});
document.querySelector("#adminPasswordModal").addEventListener("click", (event) => {
  if (event.target === event.currentTarget) {
    event.currentTarget.hidden = true;
    adminPasswordTargetId = null;
  }
});
document.querySelector("#adminPasswordForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!adminPasswordTargetId || !event.currentTarget.reportValidity()) return;
  const password = document.querySelector("#resetAdminPassword").value;
  const message = document.querySelector("#adminPasswordError");
  if (password !== document.querySelector("#confirmAdminPassword").value) {
    message.textContent = "Kedua kata sandi belum sama.";
    message.hidden = false;
    return;
  }
  const button = document.querySelector("#saveAdminPassword");
  button.disabled = true;
  message.hidden = true;
  try {
    await callUsernameAdminFunction({
      action: "reset_password",
      user_id: adminPasswordTargetId,
      password
    });
    document.querySelector("#adminPasswordModal").hidden = true;
    adminPasswordTargetId = null;
    showToast("Kata sandi berhasil diatur ulang. Sampaikan secara pribadi kepada admin.");
  } catch (error) {
    message.textContent = error.message || "Kata sandi tidak dapat diatur ulang.";
    message.hidden = false;
  } finally {
    button.disabled = false;
  }
});
elements.passwordResetForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!elements.passwordResetForm.reportValidity()) return;
  const password = document.querySelector("#newPassword").value;
  if (password !== document.querySelector("#confirmPassword").value) {
    const message = document.querySelector("#passwordResetError");
    message.textContent = "Kedua kata sandi belum sama.";
    message.hidden = false;
    return;
  }
  const button = document.querySelector("#passwordResetButton");
  button.disabled = true;
  const message = document.querySelector("#passwordResetError");
  message.hidden = true;
  try {
    const { error } = await supabaseClient.auth.updateUser({ password });
    if (error) throw error;
    passwordRecoveryMode = false;
    elements.passwordResetForm.reset();
    elements.passwordResetForm.hidden = true;
    elements.loginForm.hidden = false;
    document.querySelector("#loginHelp").textContent = "Kata sandi berhasil diubah. Silakan masuk menggunakan kata sandi baru.";
    await supabaseClient.auth.signOut();
  } catch (error) {
    console.error("Kata sandi tidak dapat diperbarui.", error);
    message.textContent = error.message || "Kata sandi tidak dapat diperbarui. Minta tautan reset yang baru.";
    message.hidden = false;
  } finally {
    button.disabled = false;
  }
});
document.querySelectorAll("[data-sign-out]").forEach((button) => button.addEventListener("click", async () => {
  const signOutButtons = document.querySelectorAll("[data-sign-out]");
  signOutButtons.forEach((item) => { item.disabled = true; });
  try {
    const { error } = await supabaseClient.auth.signOut();
    if (error) throw error;
    passwordRecoveryMode = false;
    showLoginScreen();
  } catch (error) {
    showApplicationError(error, "Tidak dapat keluar dari akun. Periksa koneksi, lalu coba lagi.");
  } finally {
    signOutButtons.forEach((item) => { item.disabled = false; });
  }
}));

initializeChartFilters();
startApplication();
