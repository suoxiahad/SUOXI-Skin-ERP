import React, { useState, useEffect, useMemo } from 'react';
import {
  Users,
  ShieldCheck,
  Stethoscope,
  Sparkles,
  Lock,
  Plus,
  Search,
  Filter,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Edit2,
  KeyRound,
  Eye,
  EyeOff,
  Check,
  Copy,
  Clock,
  Building2,
  Calendar as CalendarIcon,
  Phone,
  Mail,
  Award,
  RefreshCw,
  FileSignature,
  DollarSign,
  UserX,
  UserCheck,
  ChevronRight,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  LayoutGrid,
  Upload,
  Download,
  BadgeCheck,
  FileSpreadsheet,
} from 'lucide-react';
import { useApp } from '../../../context/AppContext.tsx';
import { api } from '../../../api/client.ts';
import {
  canAccessView,
  hasAnyPermission,
  canCreateStaffUser,
  canUpdateStaffUser,
  canManageUserRoles,
} from '../../../utils/rbac.ts';
import {
  PERMISSION_CATALOG,
  ALL_PERMISSION_KEYS,
  MENU_CONFIGURED_KEY,
  MENU_PERMISSION_TREE,
  ALL_MENU_PERMISSION_KEYS,
  MENU_ITEM_BY_KEY,
  isPermissionKeyGranted,
  isAnyPermissionKeyGranted,
  expandPermissionsToKeys,
  togglePermissionInList,
  setModulePermissionsInList,
  extractConfiguredMenuPermissions,
  materializeMenuPermissionsIfNeeded,
  toggleMenuPermissionInList,
  setMenuGroupPermissionsInList,
  setAllMenuPermissionsInList,
  isMenuViewGranted,
} from '../../../utils/permissionCatalog.ts';
import type {
  User,
  UserRole,
  ClinicRoleDefinition,
  StaffDutyRoster,
  UserSecurityLog,
  UserPermissionOverrides,
  StaffDirectoryEmployee,
} from '../../../types/index.ts';

function formatShiftLabel(shift?: string): string {
  if (shift === 'off') return 'Off Duty';
  return 'Full Day (8:00 AM - 8:00 PM)';
}

export const UserManagementView: React.FC = () => {
  const { currentView, currentUser, refreshCurrentUser, navigate, language, addToast, branches, activeBranchId } = useApp();
  const isBn = language === 'bn';

  const allowCreateStaff = canCreateStaffUser(currentUser);
  const allowUpdateStaff = canUpdateStaffUser(currentUser);
  const allowManageRoles = canManageUserRoles(currentUser);
  const allowManageRoster = hasAnyPermission(currentUser, ['users:create', 'users:update', 'users:*']);
  const allowViewSecurityLogs = canAccessView(currentUser, 'users-security');
  const allowReadUsers = hasAnyPermission(currentUser, [
    'users:read',
    'users:create',
    'users:update',
    'users:roles',
    'users:*',
  ]);
  const allowReadRosters = canAccessView(currentUser, 'users-roster');

  // Active Sub-tab derived from currentView (plus local Employee ID Directory tab)
  const [isDirectoryTabActive, setIsDirectoryTabActive] = useState(false);

  useEffect(() => {
    setIsDirectoryTabActive(false);
  }, [currentView]);

  const requestedTab = useMemo<'staff' | 'directory' | 'roles' | 'doctors' | 'roster' | 'security'>(() => {
    if (isDirectoryTabActive) return 'directory';
    if (currentView === 'users-roles') return 'roles';
    if (currentView === 'users-doctors') return 'doctors';
    if (currentView === 'users-roster') return 'roster';
    if (currentView === 'users-security') return 'security';
    return 'staff';
  }, [currentView, isDirectoryTabActive]);

  const handleTabChange = (tab: 'staff' | 'directory' | 'roles' | 'doctors' | 'roster' | 'security') => {
    if (tab === 'directory') {
      setIsDirectoryTabActive(true);
      return;
    }
    setIsDirectoryTabActive(false);
    switch (tab) {
      case 'staff':
        navigate('/users/staff');
        break;
      case 'roles':
        navigate('/users/roles');
        break;
      case 'doctors':
        navigate('/users/doctors');
        break;
      case 'roster':
        navigate('/users/roster');
        break;
      case 'security':
        navigate('/users/security');
        break;
    }
  };

  // State
  const [users, setUsers] = useState<User[]>([]);
  const [roles, setRoles] = useState<ClinicRoleDefinition[]>([]);
  const [rosters, setRosters] = useState<StaffDutyRoster[]>([]);
  const [securityLogs, setSecurityLogs] = useState<UserSecurityLog[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  // Filters for Staff Directory
  const [branchFilter, setBranchFilter] = useState('all');
  const [roleFilter, setRoleFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [evalAssistantFilter, setEvalAssistantFilter] = useState<'all' | 'only'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [togglingEvalAssistantId, setTogglingEvalAssistantId] = useState<string | null>(null);

  // Modals
  const [isAddStaffOpen, setIsAddStaffOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [showStaffPassword, setShowStaffPassword] = useState(false);
  const [tempPasswordModal, setTempPasswordModal] = useState<{ userName: string; tempPass: string } | null>(null);
  const [copiedPass, setCopiedPass] = useState(false);
  const [isRosterModalOpen, setIsRosterModalOpen] = useState(false);

  // Roles Tab selected role & search
  const [selectedRoleId, setSelectedRoleId] = useState<string>('doctor');
  const [savingRoleId, setSavingRoleId] = useState<string | null>(null);
  const [editablePermissions, setEditablePermissions] = useState<string[]>([]);
  const [permissionSearch, setPermissionSearch] = useState('');
  const [matrixTab, setMatrixTab] = useState<'menus' | 'actions'>('menus');

  // Custom Role Create / Edit / Delete Modals
  const [isRoleModalOpen, setIsRoleModalOpen] = useState(false);
  const [editingRole, setEditingRole] = useState<ClinicRoleDefinition | null>(null);
  const [roleForm, setRoleForm] = useState({
    id: '',
    name: '',
    description: '',
    cloneFromRoleId: '',
  });
  const [isSavingRoleMeta, setIsSavingRoleMeta] = useState(false);
  const [rolePendingDelete, setRolePendingDelete] = useState<ClinicRoleDefinition | null>(null);
  const [isDeletingRole, setIsDeletingRole] = useState(false);

  // Per-User Permission Overrides Modal
  const [overrideTargetUser, setOverrideTargetUser] = useState<User | null>(null);
  const [overrideData, setOverrideData] = useState<UserPermissionOverrides | null>(null);
  const [overrideAllow, setOverrideAllow] = useState<string[]>([]);
  const [overrideDeny, setOverrideDeny] = useState<string[]>([]);
  const [overrideSearch, setOverrideSearch] = useState('');
  const [overrideTab, setOverrideTab] = useState<'menus' | 'actions'>('menus');
  const [isLoadingOverrides, setIsLoadingOverrides] = useState(false);
  const [isSavingOverrides, setIsSavingOverrides] = useState(false);

  // Roster Filter
  const [rosterDate, setRosterDate] = useState('2026-11-03');
  const [rosterBranch, setRosterBranch] = useState('all');

  // 300+ Employee Directory for Staff Own / Refer Discount Verification
  const [staffDirectory, setStaffDirectory] = useState<StaffDirectoryEmployee[]>([]);
  const [isLoadingDirectory, setIsLoadingDirectory] = useState(false);
  const [directorySearch, setDirectorySearch] = useState('');
  const [directoryStatusFilter, setDirectoryStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [isBulkImportOpen, setIsBulkImportOpen] = useState(false);
  const [bulkCsvText, setBulkCsvText] = useState('');
  const [isImportingBulk, setIsImportingBulk] = useState(false);
  const [isDirectoryModalOpen, setIsDirectoryModalOpen] = useState(false);
  const [editingDirectoryEmp, setEditingDirectoryEmp] = useState<StaffDirectoryEmployee | null>(null);
  const [directoryForm, setDirectoryForm] = useState({
    employeeId: '',
    fullName: '',
    department: '',
    designation: '',
    phone: '',
    branchName: '',
    status: 'active' as 'active' | 'inactive',
    notes: '',
  });
  const [isSavingDirectoryEmp, setIsSavingDirectoryEmp] = useState(false);

  const fetchStaffDirectory = async () => {
    if (!allowReadUsers) return;
    setIsLoadingDirectory(true);
    try {
      const list = await api.staffDirectory.list();
      setStaffDirectory(list);
    } catch (err: any) {
      console.error('Failed to load staff directory:', err);
    } finally {
      setIsLoadingDirectory(false);
    }
  };

  // Load all permitted data
  const fetchData = async () => {
    setIsLoading(true);
    try {
      const [uList, rList, rosList, sLogs] = await Promise.all([
        allowReadUsers
          ? api.users
              .list({
                branchId: branchFilter !== 'all' ? branchFilter : undefined,
                role: roleFilter !== 'all' ? roleFilter : undefined,
                status: statusFilter !== 'all' ? statusFilter : undefined,
                evaluationAssistant: evalAssistantFilter === 'only' ? true : undefined,
                search: searchQuery || undefined,
              })
              .catch(() => [] as User[])
          : Promise.resolve([] as User[]),
        allowReadUsers ? api.users.listRoles().catch(() => [] as ClinicRoleDefinition[]) : Promise.resolve([] as ClinicRoleDefinition[]),
        allowReadRosters ? api.users.listRosters().catch(() => [] as StaffDutyRoster[]) : Promise.resolve([] as StaffDutyRoster[]),
        allowViewSecurityLogs ? api.users.listSecurityLogs().catch(() => [] as UserSecurityLog[]) : Promise.resolve([] as UserSecurityLog[]),
      ]);
      setUsers(uList);
      setRoles(rList);
      setRosters(rosList);
      setSecurityLogs(sLogs);
      if (rList.length > 0 && !rList.some((r) => r.id === selectedRoleId)) {
        setSelectedRoleId(rList[0].id);
      }
    } catch (err: any) {
      console.error('Failed to load user management data:', err);
      addToast({
        type: 'error',
        title: 'Failed to load user data',
        description: err.message || 'Network error',
      });
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [branchFilter, roleFilter, statusFilter, evalAssistantFilter, searchQuery, allowReadUsers, allowReadRosters, allowViewSecurityLogs]);

  useEffect(() => {
    fetchStaffDirectory();
  }, [allowReadUsers]);

  const filteredDirectory = useMemo(() => {
    const q = directorySearch.trim().toLowerCase();
    return staffDirectory.filter((emp) => {
      if (directoryStatusFilter !== 'all' && emp.status !== directoryStatusFilter) return false;
      if (!q) return true;
      return (
        emp.employeeId.toLowerCase().includes(q) ||
        emp.fullName.toLowerCase().includes(q) ||
        (emp.department && emp.department.toLowerCase().includes(q)) ||
        (emp.designation && emp.designation.toLowerCase().includes(q)) ||
        (emp.phone && emp.phone.toLowerCase().includes(q)) ||
        (emp.branchName && emp.branchName.toLowerCase().includes(q))
      );
    });
  }, [staffDirectory, directorySearch, directoryStatusFilter]);

  const parseBulkEmployees = (raw: string) => {
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return [];

    const splitLine = (line: string): string[] => {
      if (line.includes('\t')) {
        return line.split('\t').map((c) => c.trim().replace(/^"|"$/g, ''));
      }
      const cols: string[] = [];
      let cur = '';
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (inQuotes && line[i + 1] === '"') {
            cur += '"';
            i++;
          } else {
            inQuotes = !inQuotes;
          }
        } else if (ch === ',' && !inQuotes) {
          cols.push(cur.trim());
          cur = '';
        } else {
          cur += ch;
        }
      }
      cols.push(cur.trim());
      return cols;
    };

    const firstCols = splitLine(lines[0]).map((c) => c.toLowerCase().replace(/[^a-z0-9]/g, ''));
    const hasHeader =
      firstCols.some((c) => ['employeeid', 'empid', 'staffid', 'id'].includes(c)) &&
      firstCols.some((c) => ['fullname', 'name', 'staffname', 'employeename'].includes(c));

    let idIdx = 0;
    let nameIdx = 1;
    let deptIdx = 2;
    let desigIdx = 3;
    let phoneIdx = 4;
    let branchIdx = 5;
    let statusIdx = 6;
    let startRow = 0;

    if (hasHeader) {
      startRow = 1;
      idIdx = firstCols.findIndex((c) => ['employeeid', 'empid', 'staffid', 'id'].includes(c));
      nameIdx = firstCols.findIndex((c) => ['fullname', 'name', 'staffname', 'employeename'].includes(c));
      deptIdx = firstCols.findIndex((c) => ['department', 'dept'].includes(c));
      desigIdx = firstCols.findIndex((c) => ['designation', 'title', 'position', 'role'].includes(c));
      phoneIdx = firstCols.findIndex((c) => ['phone', 'mobile', 'contact', 'phonenumber'].includes(c));
      branchIdx = firstCols.findIndex((c) => ['branch', 'branchname', 'location', 'center'].includes(c));
      statusIdx = firstCols.findIndex((c) => ['status', 'active'].includes(c));
    }

    const rows: Array<{
      employeeId: string;
      fullName: string;
      department?: string;
      designation?: string;
      phone?: string;
      branchName?: string;
      status?: 'active' | 'inactive';
    }> = [];

    for (let i = startRow; i < lines.length; i++) {
      const cols = splitLine(lines[i]);
      const employeeId = (idIdx >= 0 ? cols[idIdx] : cols[0] || '').trim();
      const fullName = (nameIdx >= 0 ? cols[nameIdx] : cols[1] || '').trim();
      if (!employeeId || !fullName) continue;
      const rawStatus = (statusIdx >= 0 ? cols[statusIdx] : '').trim().toLowerCase();
      const status: 'active' | 'inactive' =
        rawStatus === 'inactive' || rawStatus === '0' || rawStatus === 'false' || rawStatus === 'disabled'
          ? 'inactive'
          : 'active';
      rows.push({
        employeeId,
        fullName,
        department: deptIdx >= 0 && cols[deptIdx] ? cols[deptIdx] : undefined,
        designation: desigIdx >= 0 && cols[desigIdx] ? cols[desigIdx] : undefined,
        phone: phoneIdx >= 0 && cols[phoneIdx] ? cols[phoneIdx] : undefined,
        branchName: branchIdx >= 0 && cols[branchIdx] ? cols[branchIdx] : undefined,
        status,
      });
    }
    return rows;
  };

  const parsedBulkRows = useMemo(() => parseBulkEmployees(bulkCsvText), [bulkCsvText]);

  const handleBulkCsvFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setBulkCsvText(String(reader.result || ''));
    };
    reader.readAsText(file);
  };

  const handleDownloadSampleCsv = () => {
    const sample = [
      'employee_id,full_name,department,designation,phone,branch_name,status',
      'EMP-1001,Nusrat Jahan,Dermatology,Consultant,+8801711000101,Shantinagar,active',
      'EMP-1002,Sadia Rahman,Front Desk,Billing Executive,+8801711000102,Gulshan,active',
      'EMP-1003,Tanvir Hasan,Operations,Branch Coordinator,+8801711000103,Uttara,active',
    ].join('\n');
    const blob = new Blob([sample], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'suoxi_staff_employee_ids_template.csv';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleSubmitBulkImport = async () => {
    if (parsedBulkRows.length === 0) {
      addToast({
        type: 'warning',
        title: 'No Valid Rows Found',
        description: 'Include at least Employee ID and Full Name columns.',
      });
      return;
    }
    setIsImportingBulk(true);
    try {
      const res = await api.staffDirectory.bulkImport(parsedBulkRows.slice(0, 2000));
      addToast({
        type: 'success',
        title: isBn ? 'এমপ্লয়ি আইডি ইম্পোর্ট সম্পন্ন' : 'Employee IDs Imported',
        description: `Imported ${res.inserted} new, updated ${res.updated}, skipped ${res.skipped}.`,
      });
      setIsBulkImportOpen(false);
      setBulkCsvText('');
      await fetchStaffDirectory();
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Bulk Import Failed',
        description: err?.message || 'Unable to import employee list.',
      });
    } finally {
      setIsImportingBulk(false);
    }
  };

  const openAddDirectoryModal = () => {
    setEditingDirectoryEmp(null);
    setDirectoryForm({
      employeeId: '',
      fullName: '',
      department: '',
      designation: '',
      phone: '',
      branchName: '',
      status: 'active',
      notes: '',
    });
    setIsDirectoryModalOpen(true);
  };

  const openEditDirectoryModal = (emp: StaffDirectoryEmployee) => {
    setEditingDirectoryEmp(emp);
    setDirectoryForm({
      employeeId: emp.employeeId,
      fullName: emp.fullName,
      department: emp.department || '',
      designation: emp.designation || '',
      phone: emp.phone || '',
      branchName: emp.branchName || '',
      status: emp.status,
      notes: emp.notes || '',
    });
    setIsDirectoryModalOpen(true);
  };

  const handleSaveDirectoryEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!directoryForm.employeeId.trim() || !directoryForm.fullName.trim()) {
      addToast({
        type: 'warning',
        title: 'Required Fields',
        description: 'Employee ID and Full Name are required.',
      });
      return;
    }
    setIsSavingDirectoryEmp(true);
    try {
      await api.staffDirectory.upsert({
        employeeId: directoryForm.employeeId.trim(),
        fullName: directoryForm.fullName.trim(),
        department: directoryForm.department.trim() || undefined,
        designation: directoryForm.designation.trim() || undefined,
        phone: directoryForm.phone.trim() || undefined,
        branchName: directoryForm.branchName.trim() || undefined,
        status: directoryForm.status,
        notes: directoryForm.notes.trim() || undefined,
      });
      addToast({
        type: 'success',
        title: editingDirectoryEmp ? 'Employee Updated' : 'Employee Added',
        description: `${directoryForm.employeeId.trim().toUpperCase()} saved to verification directory.`,
      });
      setIsDirectoryModalOpen(false);
      await fetchStaffDirectory();
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Save Failed',
        description: err?.message || 'Could not save employee record.',
      });
    } finally {
      setIsSavingDirectoryEmp(false);
    }
  };

  const handleToggleDirectoryStatus = async (emp: StaffDirectoryEmployee) => {
    const nextStatus = emp.status === 'active' ? 'inactive' : 'active';
    try {
      const updated = await api.staffDirectory.toggleStatus(emp.id, nextStatus);
      setStaffDirectory((prev) => prev.map((row) => (row.id === emp.id ? { ...row, status: updated.status } : row)));
      addToast({
        type: 'success',
        title: 'Employee Status Updated',
        description: `${emp.employeeId} is now ${nextStatus.toUpperCase()}.`,
      });
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Status Update Failed',
        description: err?.message || 'Could not update status.',
      });
    }
  };

  const handleDeleteDirectoryEmployee = async (emp: StaffDirectoryEmployee) => {
    try {
      await api.staffDirectory.remove(emp.id);
      setStaffDirectory((prev) => prev.filter((row) => row.id !== emp.id));
      addToast({
        type: 'success',
        title: 'Employee Removed',
        description: `${emp.employeeId} removed from discount directory.`,
      });
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Delete Failed',
        description: err?.message || 'Could not remove employee.',
      });
    }
  };

  // Sync permissions when selected role changes (materialize menu:* keys so menus can be toggled individually)
  useEffect(() => {
    const r = roles.find((role) => role.id === selectedRoleId);
    if (r) {
      setEditablePermissions(
        r.id === 'super_admin' ? ['*'] : materializeMenuPermissionsIfNeeded(r.permissions)
      );
    }
  }, [selectedRoleId, roles]);

  // Handle User Status Toggle
  const handleToggleStatus = async (user: User) => {
    const nextStatus = user.status === 'active' ? 'suspended' : 'active';
    try {
      const updated = await api.users.toggleStatus(user.id, nextStatus, 'Admin console toggled status');
      setUsers((prev) => prev.map((u) => (u.id === user.id ? updated : u)));
      addToast({
        type: 'success',
        title: 'Status Updated',
        description: `${user.name} is now ${nextStatus.toUpperCase()}`,
      });
      if (allowViewSecurityLogs) {
        const logs = await api.users.listSecurityLogs().catch(() => securityLogs);
        setSecurityLogs(logs);
      }
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Failed to update status',
        description: err.message,
      });
    }
  };

  // 1-Click Toggle for Assistant Evaluation Eligibility
  const handleToggleEvaluationAssistant = async (user: User) => {
    if (!allowUpdateStaff || togglingEvalAssistantId === user.id) return;
    const nextValue = !Boolean(user.isEvaluationAssistant);
    setTogglingEvalAssistantId(user.id);
    try {
      const updated = await api.users.update(user.id, { isEvaluationAssistant: nextValue });
      setUsers((prev) => {
        const mapped = prev.map((u) => (u.id === user.id ? updated : u));
        return evalAssistantFilter === 'only' && !updated.isEvaluationAssistant
          ? mapped.filter((u) => u.id !== user.id)
          : mapped;
      });
      addToast({
        type: 'success',
        title: isBn
          ? nextValue
            ? 'অ্যাসিস্ট্যান্ট তালিকায় যুক্ত হয়েছে'
            : 'অ্যাসিস্ট্যান্ট তালিকা থেকে সরানো হয়েছে'
          : nextValue
          ? 'Added to Assistant Evaluation List'
          : 'Removed from Assistant Evaluation List',
        description: isBn
          ? `${user.name} এখন ডাক্তারের অ্যাসিস্ট্যান্ট মূল্যায়ন তালিকায় ${nextValue ? 'থাকবেন' : 'থাকবেন না'}।`
          : `${user.name} ${nextValue ? 'will now appear' : 'will no longer appear'} in Assistant Evaluation.`,
      });
    } catch (err: any) {
      addToast({
        type: 'error',
        title: isBn ? 'আপডেট ব্যর্থ হয়েছে' : 'Failed to update',
        description: err.message || 'Could not update assistant evaluation flag',
      });
    } finally {
      setTogglingEvalAssistantId(null);
    }
  };

  // Handle Reset Password
  const handleResetPassword = async (user: User) => {
    try {
      const res = await api.users.resetPassword(user.id);
      setTempPasswordModal({
        userName: user.name,
        tempPass: res.tempPassword,
      });
      setCopiedPass(false);
      addToast({
        type: 'success',
        title: 'Temporary Password Generated',
        description: `Issued temporary credential for ${user.name}`,
      });
      if (allowViewSecurityLogs) {
        const logs = await api.users.listSecurityLogs().catch(() => securityLogs);
        setSecurityLogs(logs);
      }
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Reset Failed',
        description: err.message,
      });
    }
  };

  // Copy temp password
  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedPass(true);
    setTimeout(() => setCopiedPass(false), 2000);
  };

  // Save role permissions
  const handleSaveRolePermissions = async () => {
    if (!selectedRoleId) return;
    setSavingRoleId(selectedRoleId);
    try {
      const updated = await api.users.updateRole(selectedRoleId, {
        permissions: editablePermissions,
      });
      setRoles((prev) => prev.map((r) => (r.id === selectedRoleId ? updated : r)));
      if (currentUser?.role === selectedRoleId) {
        await refreshCurrentUser();
      }
      addToast({
        type: 'success',
        title: 'Permissions Saved',
        description: `RBAC permissions for ${updated.name} updated successfully`,
      });
      if (allowViewSecurityLogs) {
        const logs = await api.users.listSecurityLogs().catch(() => securityLogs);
        setSecurityLogs(logs);
      }
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Failed to save permissions',
        description: err.message,
      });
    } finally {
      setSavingRoleId(null);
    }
  };

  // Toggle single permission checkbox (expanding wildcards if needed)
  const togglePermission = (perm: string) => {
    if (selectedRoleId === 'super_admin') return;
    setEditablePermissions((prev) => togglePermissionInList(prev, perm));
  };

  const toggleModulePermissions = (moduleKeys: string[], selectAll: boolean) => {
    if (selectedRoleId === 'super_admin') return;
    setEditablePermissions((prev) => setModulePermissionsInList(prev, moduleKeys, selectAll));
  };

  const toggleMenuItem = (menuKey: string) => {
    if (selectedRoleId === 'super_admin') return;
    setEditablePermissions((prev) => toggleMenuPermissionInList(prev, menuKey, true));
  };

  const toggleMenuGroup = (groupMenuKeys: string[], selectAll: boolean) => {
    if (selectedRoleId === 'super_admin') return;
    setEditablePermissions((prev) => setMenuGroupPermissionsInList(prev, groupMenuKeys, selectAll, true));
  };

  const openCreateRoleModal = () => {
    setEditingRole(null);
    setRoleForm({
      id: '',
      name: '',
      description: '',
      cloneFromRoleId: '',
    });
    setIsRoleModalOpen(true);
  };

  const openEditRoleModal = (role: ClinicRoleDefinition) => {
    setEditingRole(role);
    setRoleForm({
      id: role.id,
      name: role.name,
      description: role.description,
      cloneFromRoleId: '',
    });
    setIsRoleModalOpen(true);
  };

  const handleSaveRoleMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roleForm.name.trim()) {
      addToast({
        type: 'warning',
        title: 'Role name required',
        description: 'Enter a descriptive role name.',
      });
      return;
    }
    setIsSavingRoleMeta(true);
    try {
      if (editingRole) {
        const updated = await api.users.updateRole(editingRole.id, {
          name: roleForm.name.trim(),
          description: roleForm.description.trim(),
        });
        setRoles((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
        addToast({
          type: 'success',
          title: 'Role Updated',
          description: `${updated.name} details saved.`,
        });
      } else {
        const sourceRole = roles.find((r) => r.id === roleForm.cloneFromRoleId);
        const clonedPermissions = sourceRole
          ? Array.from(
              new Set([
                ...expandPermissionsToKeys(sourceRole.permissions),
                ...extractConfiguredMenuPermissions(sourceRole.permissions),
              ])
            )
          : [MENU_CONFIGURED_KEY];
        const created = await api.users.createRole({
          id: roleForm.id.trim() || undefined,
          name: roleForm.name.trim(),
          description: roleForm.description.trim(),
          permissions: clonedPermissions,
        });
        setRoles((prev) => [...prev, created]);
        setSelectedRoleId(created.id);
        addToast({
          type: 'success',
          title: 'Custom Role Created',
          description: `${created.name} is ready for permission assignment.`,
        });
      }
      setIsRoleModalOpen(false);
      setEditingRole(null);
      const logs = await api.users.listSecurityLogs();
      setSecurityLogs(logs);
    } catch (err: any) {
      addToast({
        type: 'error',
        title: editingRole ? 'Failed to update role' : 'Failed to create role',
        description: err.message || 'Unable to save role',
      });
    } finally {
      setIsSavingRoleMeta(false);
    }
  };

  const handleConfirmDeleteRole = async () => {
    if (!rolePendingDelete) return;
    setIsDeletingRole(true);
    try {
      await api.users.deleteRole(rolePendingDelete.id);
      const nextRoles = roles.filter((r) => r.id !== rolePendingDelete.id);
      setRoles(nextRoles);
      if (selectedRoleId === rolePendingDelete.id && nextRoles.length > 0) {
        setSelectedRoleId(nextRoles[0].id);
      }
      addToast({
        type: 'success',
        title: 'Role Deleted',
        description: `Custom role ${rolePendingDelete.name} has been removed.`,
      });
      setRolePendingDelete(null);
      const logs = await api.users.listSecurityLogs();
      setSecurityLogs(logs);
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Cannot delete role',
        description: err.message || 'Reassign any staff using this role first.',
      });
    } finally {
      setIsDeletingRole(false);
    }
  };

  const openUserOverridesModal = async (user: User) => {
    setOverrideTargetUser(user);
    setOverrideSearch('');
    setOverrideTab('menus');
    setIsLoadingOverrides(true);
    try {
      const data = await api.users.getUserPermissions(user.id);
      setOverrideData(data);
      setOverrideAllow(data.allow || []);
      setOverrideDeny(data.deny || []);
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Failed to load user permissions',
        description: err.message || 'Network error',
      });
      setOverrideTargetUser(null);
    } finally {
      setIsLoadingOverrides(false);
    }
  };

  const setUserPermissionState = (permKey: string, state: 'inherited' | 'allow' | 'deny') => {
    if (state === 'allow') {
      const menuDef = permKey.startsWith('menu:') ? MENU_ITEM_BY_KEY[permKey] : undefined;
      const rolePerms = overrideData?.rolePermissions || [];
      let autoReadKey: string | null = null;
      if (menuDef && menuDef.requiredReadPermissions.length > 0) {
        const alreadyHasRead = isAnyPermissionKeyGranted(
          [...rolePerms, ...overrideAllow],
          menuDef.requiredReadPermissions
        );
        if (!alreadyHasRead) {
          autoReadKey = menuDef.requiredReadPermissions[0];
        }
      }
      setOverrideAllow((prev) => {
        const next = prev.includes(permKey) ? [...prev] : [...prev, permKey];
        if (autoReadKey && !next.includes(autoReadKey)) next.push(autoReadKey);
        return next;
      });
      setOverrideDeny((prev) =>
        prev.filter((k) => k !== permKey && (autoReadKey ? k !== autoReadKey : true))
      );
    } else if (state === 'deny') {
      setOverrideDeny((prev) => (prev.includes(permKey) ? prev : [...prev, permKey]));
      setOverrideAllow((prev) => prev.filter((k) => k !== permKey));
    } else {
      setOverrideAllow((prev) => prev.filter((k) => k !== permKey));
      setOverrideDeny((prev) => prev.filter((k) => k !== permKey));
    }
  };

  const handleSaveUserOverrides = async () => {
    if (!overrideTargetUser) return;
    setIsSavingOverrides(true);
    try {
      const saved = await api.users.updateUserPermissions(overrideTargetUser.id, {
        allow: overrideAllow,
        deny: overrideDeny,
        reason: 'Admin Staff Permission Override',
      });
      setOverrideData(saved);
      setUsers((prev) =>
        prev.map((u) =>
          u.id === overrideTargetUser.id ? { ...u, permissions: saved.effectivePermissions } : u
        )
      );
      if (currentUser?.id === overrideTargetUser.id) {
        await refreshCurrentUser();
      }
      addToast({
        type: 'success',
        title: 'User Permissions Updated',
        description: `Saved custom overrides for ${overrideTargetUser.name}`,
      });
      setOverrideTargetUser(null);
      if (allowViewSecurityLogs) {
        const logs = await api.users.listSecurityLogs().catch(() => securityLogs);
        setSecurityLogs(logs);
      }
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Failed to save user permissions',
        description: err.message || 'Network error',
      });
    } finally {
      setIsSavingOverrides(false);
    }
  };

  // Doctors list
  const doctorList = useMemo(() => {
    return users.filter((u) => u.role === 'doctor');
  }, [users]);

  // Therapists list
  const therapistList = useMemo(() => {
    return users.filter((u) => u.role === 'therapist');
  }, [users]);

  // Filtered Rosters for Roster tab
  const filteredRosters = useMemo(() => {
    let list = [...rosters];
    if (rosterBranch !== 'all') {
      list = list.filter((r) => r.branchId === rosterBranch);
    }
    if (rosterDate) {
      list = list.filter((r) => r.date === rosterDate);
    }
    return list;
  }, [rosters, rosterBranch, rosterDate]);

  // Form State for Add / Edit User
  const [formData, setFormData] = useState({
    employeeId: '',
    name: '',
    nameBn: '',
    email: '',
    phone: '',
    password: '123456',
    role: 'doctor' as UserRole,
    branchId: activeBranchId || branches[0]?.id || '',
    designation: '',
    specialization: '',
    bmdcRegNo: '',
    consultationFeeBDT: 0,
    followUpFeeBDT: 0,
    roomNumber: '',
    shift: 'full_day' as 'morning' | 'evening' | 'full_day',
    certifications: [] as string[],
    isEvaluationAssistant: false,
  });

  const openAddModal = () => {
    setFormData({
      employeeId: '',
      name: '',
      nameBn: '',
      email: '',
      phone: '+8801',
      password: '123456',
      role: 'doctor',
      branchId: activeBranchId || branches[0]?.id || '',
      designation: '',
      specialization: '',
      bmdcRegNo: '',
      consultationFeeBDT: 0,
      followUpFeeBDT: 0,
      roomNumber: '',
      shift: 'full_day',
      certifications: [],
      isEvaluationAssistant: false,
    });
    setShowStaffPassword(false);
    setEditingUser(null);
    setIsAddStaffOpen(true);
  };

  const openEditModal = (u: User) => {
    setEditingUser(u);
    setFormData({
      employeeId: u.employeeId || '',
      name: u.name,
      nameBn: u.nameBn || '',
      email: u.email,
      phone: u.phone,
      password: '',
      role: u.role,
      branchId: u.branchId,
      designation: u.designation || '',
      specialization: u.specialization || '',
      bmdcRegNo: u.bmdcRegNo || '',
      consultationFeeBDT: u.consultationFeeBDT ?? 0,
      followUpFeeBDT: u.followUpFeeBDT ?? 0,
      roomNumber: u.roomNumber || '',
      shift: 'full_day',
      certifications: u.certifications || [],
      isEvaluationAssistant: Boolean(u.isEvaluationAssistant),
    });
    setShowStaffPassword(false);
    setIsAddStaffOpen(true);
  };

  const handleSaveStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedEmployeeId = formData.employeeId.trim().toUpperCase();
    if (!formData.name || !trimmedEmployeeId || !formData.email || !formData.phone) {
      addToast({
        type: 'warning',
        title: isBn ? 'তথ্য অসম্পূর্ণ' : 'Incomplete Form',
        description: isBn
          ? 'অনুগ্রহ করে নাম, Employee ID, ইমেইল এবং ফোন নম্বর পূরণ করুন'
          : 'Please fill name, Employee ID, email and phone',
      });
      return;
    }

    const effectiveNewPassword = formData.password.trim() || '123456';
    if (!editingUser && effectiveNewPassword.length < 6) {
      addToast({
        type: 'warning',
        title: isBn ? 'পাসওয়ার্ড খুব ছোট' : 'Password Too Short',
        description: isBn
          ? 'নতুন স্টাফের পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে (ডিফল্ট: 123456)।'
          : 'Staff password must be at least 6 characters (default: 123456).',
      });
      return;
    }

    const { password: _unusedPass, ...baseFields } = formData;
    const payload = {
      ...baseFields,
      employeeId: trimmedEmployeeId,
      shift: 'full_day' as const,
      branchId: formData.branchId || activeBranchId || branches[0]?.id || '',
      isEvaluationAssistant: Boolean(formData.isEvaluationAssistant),
      consultationFeeBDT:
        formData.role === 'doctor'
          ? Math.max(0, Number.isFinite(Number(formData.consultationFeeBDT)) ? Number(formData.consultationFeeBDT) : 0)
          : undefined,
      followUpFeeBDT:
        formData.role === 'doctor'
          ? Math.max(0, Number.isFinite(Number(formData.followUpFeeBDT)) ? Number(formData.followUpFeeBDT) : 0)
          : undefined,
    };

    try {
      if (editingUser) {
        const updated = await api.users.update(editingUser.id, payload);
        setUsers((prev) => prev.map((u) => (u.id === editingUser.id ? updated : u)));
        if (currentUser?.id === editingUser.id) {
          await refreshCurrentUser();
        }
        addToast({
          type: 'success',
          title: 'Staff Profile Updated',
          description: `${updated.name} updated successfully`,
        });
      } else {
        const created = await api.users.create({
          ...payload,
          password: effectiveNewPassword,
        });
        setUsers((prev) => [created, ...prev]);
        addToast({
          type: 'success',
          title: isBn ? 'নতুন স্টাফ নিবন্ধিত হয়েছে' : 'Staff Registered',
          description: isBn
            ? `${created.name} (${created.branchName}) যুক্ত হয়েছেন · ডিফল্ট পাসওয়ার্ড: ${effectiveNewPassword}`
            : `${created.name} added to ${created.branchName} · Initial password: ${effectiveNewPassword}`,
        });
      }
      setIsAddStaffOpen(false);
      setEditingUser(null);
      const [logs, latestRoles] = await Promise.all([api.users.listSecurityLogs(), api.users.listRoles()]);
      setSecurityLogs(logs);
      setRoles(latestRoles);
    } catch (err: any) {
      addToast({
        type: 'error',
        title: isBn ? 'ব্যর্থ হয়েছে' : 'Failed to save',
        description: err.message,
      });
    }
  };

  // Form State for Roster Scheduling
  const [rosterForm, setRosterForm] = useState({
    staffId: '',
    branchId: activeBranchId || branches[0]?.id || '',
    date: new Date().toISOString().substring(0, 10),
    shift: 'full_day' as 'morning' | 'evening' | 'full_day' | 'off',
    roomNumber: 'Treatment Suite 1',
    assignedDoctorName: 'Dr. Nusrat Jahan',
    notes: '',
  });

  const handleSaveRoster = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rosterForm.staffId || !rosterForm.date) {
      addToast({
        type: 'warning',
        title: isBn ? 'তথ্য অসম্পূর্ণ' : 'Incomplete Form',
        description: 'Select staff and date',
      });
      return;
    }
    try {
      const saved = await api.users.saveRoster(rosterForm);
      setRosters((prev) => {
        const idx = prev.findIndex((r) => r.staffId === saved.staffId && r.date === saved.date);
        if (idx !== -1) {
          const next = [...prev];
          next[idx] = saved;
          return next;
        }
        return [saved, ...prev];
      });
      setIsRosterModalOpen(false);
      addToast({
        type: 'success',
        title: isBn ? 'রোস্টার শিডিউল সংরক্ষিত' : 'Duty Roster Updated',
        description: `Duty scheduled for ${saved.staffName}`,
      });
    } catch (err: any) {
      addToast({
        type: 'error',
        title: isBn ? 'রোস্টার ব্যর্থ' : 'Failed to schedule',
        description: err.message,
      });
    }
  };

  const selectedRoleDef = useMemo(
    () => roles.find((r) => r.id === selectedRoleId) || null,
    [roles, selectedRoleId]
  );

  const selectedPermissionCount = useMemo(
    () => expandPermissionsToKeys(editablePermissions).length,
    [editablePermissions]
  );

  const selectedMenuCount = useMemo(
    () =>
      MENU_PERMISSION_TREE.reduce(
        (acc, group) =>
          acc +
          group.items.filter((item) =>
            isMenuViewGranted(editablePermissions, item.viewId, selectedRoleId)
          ).length,
        0
      ),
    [editablePermissions, selectedRoleId]
  );

  const filteredMenuTree = useMemo(() => {
    const q = permissionSearch.trim().toLowerCase();
    if (!q) return MENU_PERMISSION_TREE;
    return MENU_PERMISSION_TREE.map((group) => ({
      ...group,
      items: group.items.filter(
        (item) =>
          group.title.toLowerCase().includes(q) ||
          group.titleBn.toLowerCase().includes(q) ||
          item.label.toLowerCase().includes(q) ||
          item.labelBn.toLowerCase().includes(q) ||
          item.key.toLowerCase().includes(q)
      ),
    })).filter((group) => group.items.length > 0);
  }, [permissionSearch]);

  const filteredPermissionCatalog = useMemo(() => {
    const q = permissionSearch.trim().toLowerCase();
    if (!q) return PERMISSION_CATALOG;
    return PERMISSION_CATALOG.map((mod) => ({
      ...mod,
      items: mod.items.filter(
        (item) =>
          mod.category.toLowerCase().includes(q) ||
          item.label.toLowerCase().includes(q) ||
          item.key.toLowerCase().includes(q)
      ),
    })).filter((mod) => mod.items.length > 0);
  }, [permissionSearch]);

  const filteredOverrideMenuTree = useMemo(() => {
    const q = overrideSearch.trim().toLowerCase();
    if (!q) return MENU_PERMISSION_TREE;
    return MENU_PERMISSION_TREE.map((group) => ({
      ...group,
      items: group.items.filter(
        (item) =>
          group.title.toLowerCase().includes(q) ||
          group.titleBn.toLowerCase().includes(q) ||
          item.label.toLowerCase().includes(q) ||
          item.labelBn.toLowerCase().includes(q) ||
          item.key.toLowerCase().includes(q)
      ),
    })).filter((group) => group.items.length > 0);
  }, [overrideSearch]);

  const filteredOverrideCatalog = useMemo(() => {
    const q = overrideSearch.trim().toLowerCase();
    if (!q) return PERMISSION_CATALOG;
    return PERMISSION_CATALOG.map((mod) => ({
      ...mod,
      items: mod.items.filter(
        (item) =>
          mod.category.toLowerCase().includes(q) ||
          item.label.toLowerCase().includes(q) ||
          item.key.toLowerCase().includes(q)
      ),
    })).filter((mod) => mod.items.length > 0);
  }, [overrideSearch]);

  return (
    <div className="space-y-6 pb-12">
      {/* Top Header & Branding */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white p-6 rounded-2xl border border-slate-200 shadow-2xs">
        <div>
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-gradient-to-tr from-blue-600 to-cyan-500 flex items-center justify-center text-white shadow-sm">
              <Users className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
                <span>{isBn ? 'ইউজার ম্যানেজমেন্ট' : 'User Management'}</span>
                <span className="text-xs px-2.5 py-0.5 rounded-md font-semibold bg-cyan-50 text-cyan-700 border border-cyan-200">
                  RBAC 2.0
                </span>
              </h1>
              <p className="text-xs text-slate-500 mt-0.5">
                {isBn
                  ? 'ডাক্তার, লেজার থেরাপিস্ট, ক্যাশিয়ার ও কর্মীদের প্রোফাইল, রোল পারমিশন এবং ডিউটি রোস্টার পরিচালনা'
                  : 'Manage clinical doctors, certified therapists, cashiers, role permissions, and duty rosters'}
              </p>
            </div>
          </div>
        </div>

        {/* Quick Action Buttons */}
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={fetchData}
            disabled={isLoading}
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-all cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>{isBn ? 'রিফ্রেশ' : 'Refresh'}</span>
          </button>

          {allowManageRoster && (
            <button
              type="button"
              onClick={() => setIsRosterModalOpen(true)}
              className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-cyan-700 bg-cyan-50 hover:bg-cyan-100 border border-cyan-200 rounded-xl transition-all cursor-pointer"
            >
              <CalendarIcon className="w-3.5 h-3.5" />
              <span>{isBn ? 'ডিউটি শিডিউল' : 'Schedule Duty'}</span>
            </button>
          )}

          {allowCreateStaff && (
            <button
              type="button"
              onClick={openAddModal}
              className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-blue-600 to-cyan-600 hover:from-blue-700 hover:to-cyan-700 rounded-xl shadow-xs transition-all cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{isBn ? 'নতুন স্টাফ যুক্ত করুন' : 'Add New Staff'}</span>
            </button>
          )}
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Card 1: Total Staff */}
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              {isBn ? 'মোট সক্রিয় কর্মী' : 'Total Active Staff'}
            </p>
            <h3 className="text-2xl font-bold text-slate-900 mt-1">
              {users.filter((u) => u.status === 'active').length}
              <span className="text-xs font-normal text-slate-400 ml-1.5">/ {users.length} registered</span>
            </h3>
            <p className="text-[11px] text-slate-500 mt-1 flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0"></span>
              <span className="truncate">
                {branches.filter((b) => b.isActive !== false).map((b) => b.name).join(', ') || 'No active branches'}
              </span>
            </p>
          </div>
          <div className="w-12 h-12 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
            <Users className="w-6 h-6" />
          </div>
        </div>

        {/* Card 2: Doctors & Specialists */}
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              {isBn ? 'ডাক্তার ও বিশেষজ্ঞ' : 'Doctors & Specialists'}
            </p>
            <h3 className="text-2xl font-bold text-slate-900 mt-1">
              {doctorList.length}
              <span className="text-xs font-normal text-emerald-600 ml-1.5 font-semibold">100% BMDC Reg</span>
            </h3>
            <p className="text-[11px] text-slate-500 mt-1 flex items-center gap-1">
              <FileSignature className="w-3.5 h-3.5 text-blue-600" />
              <span>Digital Signature Verified</span>
            </p>
          </div>
          <div className="w-12 h-12 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
            <Stethoscope className="w-6 h-6" />
          </div>
        </div>

        {/* Card 3: Certified Therapists */}
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              {isBn ? 'সার্টিফাইড থেরাপিস্ট' : 'Certified Therapists'}
            </p>
            <h3 className="text-2xl font-bold text-slate-900 mt-1">
              {therapistList.length}
              <span className="text-xs font-normal text-purple-600 ml-1.5 font-semibold">Laser Certified</span>
            </h3>
            <p className="text-[11px] text-slate-500 mt-1 flex items-center gap-1">
              <Award className="w-3.5 h-3.5 text-purple-600" />
              <span>HydraFacial, Q-Switch, CO2</span>
            </p>
          </div>
          <div className="w-12 h-12 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center">
            <Sparkles className="w-6 h-6" />
          </div>
        </div>

        {/* Card 4: Security & Audit */}
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
              {isBn ? 'সিকিউরিটি অডিট লগ' : 'Security Audit Trail'}
            </p>
            <h3 className="text-2xl font-bold text-slate-900 mt-1">
              {securityLogs.length}
              <span className="text-xs font-normal text-slate-400 ml-1.5">events</span>
            </h3>
            <p className="text-[11px] text-emerald-600 mt-1 flex items-center gap-1 font-medium">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>2FA & IP Tracking Active</span>
            </p>
          </div>
          <div className="w-12 h-12 rounded-xl bg-cyan-50 text-cyan-600 flex items-center justify-center">
            <Lock className="w-6 h-6" />
          </div>
        </div>
      </div>

      {/* Navigation Sub-Tabs */}
      {(() => {
        const allTabs = [
          { id: 'staff' as const, viewId: 'users-staff', label: isBn ? 'স্টাফ ডিরেক্টরি' : 'Staff Directory', icon: Users, count: users.length },
          { id: 'directory' as const, viewId: 'users-staff', label: isBn ? 'এমপ্লয়ি আইডি (৩০০+)' : 'Employee Directory (300+)', icon: BadgeCheck, count: staffDirectory.length },
          { id: 'roles' as const, viewId: 'users-roles', label: isBn ? 'রোলস ও পারমিশন' : 'Roles & Permissions', icon: ShieldCheck, count: roles.length },
          { id: 'doctors' as const, viewId: 'users-doctors', label: isBn ? 'ডাক্তার ও বিশেষজ্ঞ' : 'Doctors & Specialists', icon: Stethoscope, count: doctorList.length },
          { id: 'roster' as const, viewId: 'users-roster', label: isBn ? 'থেরাপিস্ট ও ডিউটি রোস্টার' : 'Therapists & Duty Roster', icon: Sparkles, count: rosters.length },
          { id: 'security' as const, viewId: 'users-security', label: isBn ? 'লগইন ও সিকিউরিটি অডিট' : 'Login & Security Audit', icon: Lock, count: securityLogs.length },
        ];
        const visibleTabs = allTabs.filter((tab) => canAccessView(currentUser, tab.viewId));
        return (
          <div className="flex border-b border-slate-200 bg-white px-4 rounded-t-xl overflow-x-auto no-scrollbar">
            {visibleTabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = requestedTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => handleTabChange(tab.id)}
                  className={`flex items-center gap-2 py-3.5 px-4 text-xs font-semibold border-b-2 transition-all cursor-pointer whitespace-nowrap ${
                    isActive
                      ? 'border-blue-600 text-blue-700 bg-blue-50/50'
                      : 'border-transparent text-slate-500 hover:text-slate-800 hover:border-slate-300'
                  }`}
                >
                  <Icon className={`w-4 h-4 ${isActive ? 'text-blue-600' : 'text-slate-400'}`} />
                  <span>{tab.label}</span>
                  <span
                    className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                      isActive ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>
        );
      })()}

      {/* ========================================================================= */}
      {/* TAB 1: STAFF DIRECTORY                                                    */}
      {/* ========================================================================= */}
      {requestedTab === 'staff' && canAccessView(currentUser, 'users-staff') && (
        <div className="space-y-4">
          {/* Filters Bar */}
          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs flex flex-col md:flex-row items-center justify-between gap-3">
            <div className="flex-1 w-full relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={isBn ? 'নাম, ফোন নম্বর, স্পেশালাইজেশন বা BMDC দিয়ে সার্চ...' : 'Search staff by name, phone, email, BMDC...'}
                className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-blue-500 bg-slate-50/50"
              />
            </div>

            <div className="flex items-center gap-2.5 w-full md:w-auto">
              {/* Branch Filter */}
              <select
                value={branchFilter}
                onChange={(e) => setBranchFilter(e.target.value)}
                className="text-xs border border-slate-200 rounded-lg px-3 py-2 bg-white text-slate-700 focus:outline-hidden focus:ring-2 focus:ring-blue-500"
              >
                <option value="all">{isBn ? 'সব ব্রাঞ্চ' : 'All Branches'}</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>

              {/* Role Filter */}
              <select
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                className="text-xs border border-slate-200 rounded-lg px-3 py-2 bg-white text-slate-700 focus:outline-hidden focus:ring-2 focus:ring-blue-500"
              >
                <option value="all">All Roles</option>
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>

              {/* Status Filter */}
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="text-xs border border-slate-200 rounded-lg px-3 py-2 bg-white text-slate-700 focus:outline-hidden focus:ring-2 focus:ring-blue-500"
              >
                <option value="all">{isBn ? 'সকল স্ট্যাটাস' : 'All Status'}</option>
                <option value="active">Active</option>
                <option value="suspended">Suspended</option>
                <option value="inactive">Inactive</option>
              </select>

              {/* Evaluation Assistant Filter */}
              <select
                value={evalAssistantFilter}
                onChange={(e) => setEvalAssistantFilter(e.target.value as 'all' | 'only')}
                className="text-xs border border-slate-200 rounded-lg px-3 py-2 bg-white text-slate-700 focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
              >
                <option value="all">{isBn ? 'মূল্যায়ন: সকল স্টাফ' : 'Eval List: All Staff'}</option>
                <option value="only">{isBn ? 'শুধু অ্যাসিস্ট্যান্ট তালিকা' : 'Eval Assistants Only'}</option>
              </select>
            </div>
          </div>

          {/* Staff Table */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider text-[11px]">
                  <tr>
                    <th className="py-3 px-4">Staff Member</th>
                    <th className="py-3 px-4">Role & Designation</th>
                    <th className="py-3 px-4">Clinic Branch</th>
                    <th className="py-3 px-4">Contact Info</th>
                    <th className="py-3 px-4">Shift & Room</th>
                    <th className="py-3 px-4 whitespace-nowrap">{isBn ? 'মূল্যায়ন তালিকা' : 'Eval Assistant'}</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {users.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-400">
                        {isBn ? 'কোন কর্মী পাওয়া যায়নি' : 'No staff members match the selected criteria.'}
                      </td>
                    </tr>
                  ) : (
                    users.map((u) => {
                      const isDoctor = u.role === 'doctor';
                      const isTherapist = u.role === 'therapist';
                      return (
                        <tr key={u.id} className="hover:bg-slate-50/80 transition-colors">
                          {/* Name & Avatar */}
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-3">
                              <div
                                className={`w-9 h-9 rounded-full flex items-center justify-center font-bold text-xs shrink-0 ${
                                  isDoctor
                                    ? 'bg-blue-100 text-blue-700 border border-blue-200'
                                    : isTherapist
                                    ? 'bg-purple-100 text-purple-700 border border-purple-200'
                                    : u.role === 'super_admin'
                                    ? 'bg-amber-100 text-amber-700 border border-amber-200'
                                    : 'bg-slate-100 text-slate-700 border border-slate-200'
                                }`}
                              >
                                {u.name.charAt(0)}
                              </div>
                              <div>
                                <div className="flex items-center gap-2">
                                  <p className="font-semibold text-slate-900 leading-tight">{u.name}</p>
                                  {u.employeeId && (
                                    <span className="font-mono text-[11px] font-semibold text-emerald-700 tabular-nums">
                                      · {u.employeeId}
                                    </span>
                                  )}
                                </div>
                                {u.nameBn && <p className="text-[11px] text-slate-500 font-normal">{u.nameBn}</p>}
                                {u.bmdcRegNo && (
                                  <span className="inline-flex items-center gap-1 text-[10px] text-emerald-700 font-semibold bg-emerald-50 px-1.5 py-0.5 rounded-sm border border-emerald-200 mt-0.5">
                                    <CheckCircle2 className="w-2.5 h-2.5" />
                                    {u.bmdcRegNo}
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>

                          {/* Role & Designation */}
                          <td className="py-3 px-4">
                            <span
                              className={`inline-block px-2 py-0.5 text-[10px] font-bold rounded-md uppercase tracking-wider ${
                                isDoctor
                                  ? 'bg-blue-50 text-blue-700 border border-blue-200'
                                  : isTherapist
                                  ? 'bg-purple-50 text-purple-700 border border-purple-200'
                                  : u.role === 'cashier'
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : u.role === 'super_admin'
                                  ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                  : 'bg-slate-100 text-slate-600 border border-slate-200'
                              }`}
                            >
                              {roles.find((r) => r.id === u.role)?.name || u.role.replace(/_/g, ' ')}
                            </span>
                            <p className="text-[11px] text-slate-500 truncate max-w-[200px] mt-0.5">
                              {u.designation || u.specialization || 'Clinical Staff'}
                            </p>
                          </td>

                          {/* Branch */}
                          <td className="py-3 px-4">
                            <span className="flex items-center gap-1.5 font-medium text-slate-700">
                              <Building2 className="w-3.5 h-3.5 text-slate-400" />
                              <span>{u.branchName}</span>
                            </span>
                          </td>

                          {/* Contact Info */}
                          <td className="py-3 px-4">
                            <p className="font-mono text-slate-800">{u.phone}</p>
                            <p className="text-slate-400 text-[11px] truncate max-w-[160px]">{u.email}</p>
                          </td>

                          {/* Shift & Room */}
                          <td className="py-3 px-4">
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700">
                              <Clock className="w-3 h-3 text-slate-400" />
                              {formatShiftLabel(u.shift)}
                            </span>
                            {u.roomNumber && (
                              <p className="text-[10px] text-slate-500 truncate max-w-[140px] mt-0.5">
                                {u.roomNumber}
                              </p>
                            )}
                          </td>

                          {/* Assistant Evaluation 1-Click Switch */}
                          <td className="py-3 px-4 whitespace-nowrap">
                            <button
                              type="button"
                              role="switch"
                              aria-checked={Boolean(u.isEvaluationAssistant)}
                              disabled={!allowUpdateStaff || togglingEvalAssistantId === u.id}
                              onClick={() => handleToggleEvaluationAssistant(u)}
                              title={
                                u.isEvaluationAssistant
                                  ? 'Included in Assistant Evaluation picker — click to remove'
                                  : 'Click to include in Assistant Evaluation picker'
                              }
                              className={`inline-flex items-center gap-2 group ${
                                allowUpdateStaff ? 'cursor-pointer' : 'opacity-60 cursor-not-allowed'
                              }`}
                            >
                              <span
                                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
                                  u.isEvaluationAssistant
                                    ? 'bg-emerald-600 border-emerald-600'
                                    : 'bg-slate-200 border-slate-300'
                                }`}
                              >
                                <span
                                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                                    u.isEvaluationAssistant ? 'translate-x-4' : 'translate-x-0.5'
                                  }`}
                                />
                              </span>
                              <span
                                className={`text-[11px] font-semibold ${
                                  u.isEvaluationAssistant ? 'text-emerald-700' : 'text-slate-400'
                                }`}
                              >
                                {togglingEvalAssistantId === u.id
                                  ? '...'
                                  : u.isEvaluationAssistant
                                  ? isBn
                                    ? 'চালু'
                                    : 'Yes'
                                  : isBn
                                  ? 'বন্ধ'
                                  : 'Off'}
                              </span>
                            </button>
                          </td>

                          {/* Status */}
                          <td className="py-3 px-4">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                                u.status === 'active'
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : u.status === 'suspended'
                                  ? 'bg-rose-50 text-rose-700 border border-rose-200'
                                  : 'bg-slate-100 text-slate-500'
                              }`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  u.status === 'active'
                                    ? 'bg-emerald-500'
                                    : u.status === 'suspended'
                                    ? 'bg-rose-500'
                                    : 'bg-slate-400'
                                }`}
                              ></span>
                              {u.status || 'active'}
                            </span>
                          </td>

                          {/* Actions */}
                          <td className="py-3 px-4 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              {/* Individual Permission Overrides */}
                              {u.role !== 'super_admin' && allowManageRoles && (
                                <button
                                  type="button"
                                  onClick={() => openUserOverridesModal(u)}
                                  title="Custom User Permissions"
                                  className="p-1.5 rounded-lg text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 transition-colors cursor-pointer"
                                >
                                  <SlidersHorizontal className="w-3.5 h-3.5" />
                                </button>
                              )}

                              {/* Edit Profile */}
                              {allowUpdateStaff && (
                                <button
                                  type="button"
                                  onClick={() => openEditModal(u)}
                                  title="Edit Staff Profile"
                                  className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-blue-50 transition-colors cursor-pointer"
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                </button>
                              )}

                              {/* Reset Temporary Password */}
                              {allowUpdateStaff && (
                                <button
                                  type="button"
                                  onClick={() => handleResetPassword(u)}
                                  title="Issue Temporary Password"
                                  className="p-1.5 rounded-lg text-slate-500 hover:text-amber-600 hover:bg-amber-50 transition-colors cursor-pointer"
                                >
                                  <KeyRound className="w-3.5 h-3.5" />
                                </button>
                              )}

                              {/* Toggle Active / Suspended */}
                              {allowUpdateStaff && (
                                <button
                                  type="button"
                                  onClick={() => handleToggleStatus(u)}
                                  title={u.status === 'active' ? 'Suspend Account' : 'Activate Account'}
                                  className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                                    u.status === 'active'
                                      ? 'text-slate-500 hover:text-rose-600 hover:bg-rose-50'
                                      : 'text-slate-500 hover:text-emerald-600 hover:bg-emerald-50'
                                  }`}
                                >
                                  {u.status === 'active' ? <UserX className="w-3.5 h-3.5" /> : <UserCheck className="w-3.5 h-3.5" />}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: ROLES & PERMISSIONS (RBAC MATRIX)                                  */}
      {/* ========================================================================= */}
      {requestedTab === 'roles' && canAccessView(currentUser, 'users-roles') && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Roles Selection (Left 4 cols) */}
          <div className="lg:col-span-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-800 tracking-tight">Clinic Roles</h3>
                <p className="text-[11px] text-slate-400">{roles.length} active roles</p>
              </div>
              {allowManageRoles && (
                <button
                  type="button"
                  onClick={openCreateRoleModal}
                  className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-lg shadow-xs transition-colors cursor-pointer flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Create Role</span>
                </button>
              )}
            </div>

            <div className="space-y-2 max-h-[700px] overflow-y-auto pr-1">
              {roles.map((r) => {
                const isSelected = selectedRoleId === r.id;
                const activeCount = r.permissions.includes('*')
                  ? ALL_PERMISSION_KEYS.length
                  : expandPermissionsToKeys(r.permissions).length;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setSelectedRoleId(r.id)}
                    className={`w-full text-left p-3 rounded-xl border transition-all cursor-pointer flex items-center justify-between ${
                      isSelected
                        ? 'border-blue-500 bg-blue-50/50 shadow-2xs'
                        : 'border-slate-200 bg-white hover:bg-slate-50 hover:border-slate-300'
                    }`}
                  >
                    <div className="min-w-0 pr-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-xs text-slate-900 truncate">{r.name}</span>
                        {r.isSystemRole !== false ? (
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-sm bg-amber-50 text-amber-700 border border-amber-200 uppercase shrink-0">
                            System
                          </span>
                        ) : (
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-sm bg-indigo-50 text-indigo-700 border border-indigo-200 uppercase shrink-0">
                            Custom
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-1">
                        {r.description || `Role key: ${r.id}`}
                      </p>
                      <span className="text-[10px] text-slate-400 mt-1 inline-block">
                        {r.permissions.includes('*') ? 'Full Unrestricted Access' : `${activeCount} permissions`} •{' '}
                        {r.userCount} users
                      </span>
                    </div>
                    <ChevronRight
                      className={`w-4 h-4 shrink-0 transition-transform ${
                        isSelected ? 'text-blue-600 translate-x-0.5' : 'text-slate-300'
                      }`}
                    />
                  </button>
                );
              })}
            </div>
          </div>

          {/* Granular Permission Checklist (Right 8 cols) */}
          <div className="lg:col-span-8 bg-white p-6 rounded-xl border border-slate-200 shadow-2xs space-y-5">
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-base font-bold text-slate-900 tracking-tight truncate">
                    Permissions Matrix: {selectedRoleDef?.name || selectedRoleId}
                  </h3>
                  {selectedRoleDef && allowManageRoles && (
                    <button
                      type="button"
                      onClick={() => openEditRoleModal(selectedRoleDef)}
                      title="Edit Role Name & Description"
                      className="p-1 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-md cursor-pointer"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {selectedRoleDef && selectedRoleDef.isSystemRole === false && allowManageRoles && (
                    <button
                      type="button"
                      onClick={() => setRolePendingDelete(selectedRoleDef)}
                      title="Delete Custom Role"
                      className="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-md cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Configure granular role-based privileges across every clinic module
                </p>
              </div>

              <div className="flex items-center gap-2.5 shrink-0 flex-wrap">
                <span className="text-xs text-slate-500">
                  <span className="font-bold text-teal-600">{selectedMenuCount}</span> /{' '}
                  {ALL_MENU_PERMISSION_KEYS.length} menus •{' '}
                  <span className="font-bold text-blue-600">{selectedPermissionCount}</span> /{' '}
                  {ALL_PERMISSION_KEYS.length} actions
                </span>
                {allowManageRoles && (
                  <button
                    type="button"
                    onClick={handleSaveRolePermissions}
                    disabled={savingRoleId === selectedRoleId || selectedRoleId === 'super_admin'}
                    className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold text-xs rounded-xl shadow-xs transition-colors cursor-pointer flex items-center gap-1.5"
                  >
                    {savingRoleId === selectedRoleId ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Check className="w-3.5 h-3.5" />
                    )}
                    <span>Save Changes</span>
                  </button>
                )}
              </div>
            </div>

            {selectedRoleId === 'super_admin' && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  Super Admin always retains full unrestricted system access across all clinic modules and branches.
                </span>
              </div>
            )}

            {/* Matrix Mode Switcher: Menu & Sub-Menu Tree vs Feature Actions */}
            <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 p-1.5 rounded-xl border border-slate-200">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setMatrixTab('menus')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    matrixTab === 'menus'
                      ? 'bg-white text-teal-700 shadow-2xs border border-teal-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span>{isBn ? 'মেনু ও সাব-মেনু অ্যাক্সেস' : 'Menu & Sub-Menu Access'}</span>
                  <span className="text-[10px] px-1.5 py-0.2 rounded-sm bg-teal-50 text-teal-700 font-bold">
                    {selectedMenuCount}/{ALL_MENU_PERMISSION_KEYS.length}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setMatrixTab('actions')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    matrixTab === 'actions'
                      ? 'bg-white text-blue-700 shadow-2xs border border-blue-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>{isBn ? 'ফিচার ও অ্যাকশন পারমিশন' : 'Feature & Action Permissions'}</span>
                  <span className="text-[10px] px-1.5 py-0.2 rounded-sm bg-blue-50 text-blue-700 font-bold">
                    {selectedPermissionCount}/{ALL_PERMISSION_KEYS.length}
                  </span>
                </button>
              </div>
            </div>

            {/* Search + Bulk Actions Toolbar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={permissionSearch}
                  onChange={(e) => setPermissionSearch(e.target.value)}
                  placeholder={
                    matrixTab === 'menus'
                      ? isBn
                        ? 'সাইডবার মেনু বা সাব-মেনু খুঁজুন...'
                        : 'Search sidebar menu or sub-menu...'
                      : 'Search module or permission key...'
                  }
                  className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50/50 focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                />
              </div>
              {selectedRoleId !== 'super_admin' && allowManageRoles && matrixTab === 'menus' && (
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setEditablePermissions((prev) => setAllMenuPermissionsInList(prev, true, true))
                    }
                    className="px-2.5 py-1.5 text-[11px] font-semibold text-teal-700 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg cursor-pointer"
                  >
                    {isBn ? 'সব মেনু চালু করুন' : 'Select All Menus'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setEditablePermissions((prev) => setAllMenuPermissionsInList(prev, false, false))
                    }
                    className="px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg cursor-pointer"
                  >
                    {isBn ? 'সব মেনু বন্ধ করুন' : 'Clear All Menus'}
                  </button>
                </div>
              )}
              {selectedRoleId !== 'super_admin' && allowManageRoles && matrixTab === 'actions' && (
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setEditablePermissions((prev) =>
                        Array.from(new Set([...ALL_PERMISSION_KEYS, ...extractConfiguredMenuPermissions(prev)]))
                      )
                    }
                    className="px-2.5 py-1.5 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg cursor-pointer"
                  >
                    Grant All Actions
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setEditablePermissions((prev) => extractConfiguredMenuPermissions(prev))
                    }
                    className="px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg cursor-pointer"
                  >
                    Clear All Actions
                  </button>
                </div>
              )}
            </div>

            {matrixTab === 'menus' ? (
              <div className="space-y-3">
                <p className="text-[11px] text-slate-500 bg-teal-50/50 border border-teal-100 rounded-lg px-3 py-2">
                  {isBn
                    ? 'প্রতিটি মেইন মেনু ও সাব-মেনু আলাদাভাবে চালু বা বন্ধ করতে পারবেন। কোনো সাব-মেনু সিলেক্ট করলে ওই পেজ লোড হওয়ার ন্যূনতম রিড অ্যাক্সেস স্বয়ংক্রিয়ভাবে যুক্ত হবে।'
                    : 'Toggle any Sidebar main menu or individual sub-menu freely for this role. Enabling a sub-menu automatically grants its minimal read permission so the screen loads cleanly.'}
                </p>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 max-h-[600px] overflow-y-auto pr-1">
                  {filteredMenuTree.map((group) => {
                    const groupKeys = group.items.map((item) => item.key);
                    const grantedCount = group.items.filter((item) =>
                      isMenuViewGranted(editablePermissions, item.viewId, selectedRoleId)
                    ).length;
                    const allGroupSelected = grantedCount === groupKeys.length && groupKeys.length > 0;

                    return (
                      <div
                        key={group.id}
                        className="rounded-xl border border-slate-200 bg-slate-50/40 p-3.5 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 pb-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-xs font-bold text-slate-800 truncate">
                              {isBn ? group.titleBn : group.title}
                            </span>
                            <span className="text-[10px] font-semibold text-teal-700 bg-teal-50 border border-teal-200 px-1.5 py-0.5 rounded-sm shrink-0">
                              {grantedCount}/{groupKeys.length}
                            </span>
                          </div>
                          {selectedRoleId !== 'super_admin' && allowManageRoles && (
                            <button
                              type="button"
                              onClick={() => toggleMenuGroup(groupKeys, !allGroupSelected)}
                              className="text-[11px] font-semibold text-teal-700 hover:text-teal-800 cursor-pointer shrink-0"
                            >
                              {allGroupSelected
                                ? isBn
                                  ? 'সব বন্ধ'
                                  : 'Clear'
                                : isBn
                                ? 'সব চালু'
                                : 'Select All'}
                            </button>
                          )}
                        </div>

                        <div className="space-y-1.5">
                          {group.items.map((item) => {
                            const isChecked = isMenuViewGranted(
                              editablePermissions,
                              item.viewId,
                              selectedRoleId
                            );
                            return (
                              <label
                                key={item.key}
                                className={`flex items-center justify-between gap-2 p-2 rounded-lg border transition-all ${
                                  selectedRoleId === 'super_admin' || !allowManageRoles
                                    ? 'cursor-default opacity-80'
                                    : 'cursor-pointer'
                                } ${
                                  isChecked
                                    ? 'bg-white border-teal-200 shadow-2xs'
                                    : 'bg-slate-50/70 border-slate-200/70 hover:bg-white'
                                }`}
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    disabled={selectedRoleId === 'super_admin' || !allowManageRoles}
                                    onChange={() => toggleMenuItem(item.key)}
                                    className="w-4 h-4 rounded-sm border-slate-300 text-teal-600 focus:ring-teal-500 cursor-pointer shrink-0"
                                  />
                                  <div className="min-w-0">
                                    <span className="text-xs font-semibold text-slate-800 block truncate">
                                      {isBn ? item.labelBn : item.label}
                                    </span>
                                    <span className="text-[10px] text-slate-400 font-mono block truncate">
                                      {item.viewId}
                                    </span>
                                  </div>
                                </div>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              /* Modules Checkboxes */
              <div className="space-y-6 max-h-[600px] overflow-y-auto pr-2">
                {filteredPermissionCatalog.map((module) => {
                  const moduleKeys = module.items.map((item) => item.key);
                  const grantedCount = moduleKeys.filter((k) =>
                    isPermissionKeyGranted(editablePermissions, k)
                  ).length;
                  const allModuleSelected = grantedCount === moduleKeys.length && moduleKeys.length > 0;

                  return (
                    <div key={module.id} className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-1.5">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                            {module.category}
                          </span>
                          <span className="text-[10px] font-semibold text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded-sm">
                            {grantedCount}/{moduleKeys.length}
                          </span>
                        </div>
                        {selectedRoleId !== 'super_admin' && allowManageRoles && (
                          <button
                            type="button"
                            onClick={() => toggleModulePermissions(moduleKeys, !allModuleSelected)}
                            className="text-[11px] font-semibold text-blue-600 hover:text-blue-700 cursor-pointer"
                          >
                            {allModuleSelected ? 'Clear Module' : 'Select All'}
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        {module.items.map((item) => {
                          const isChecked = isPermissionKeyGranted(editablePermissions, item.key);
                          return (
                            <label
                              key={item.key}
                              className={`flex items-start gap-2.5 p-2.5 rounded-lg border transition-all ${
                                selectedRoleId === 'super_admin' || !allowManageRoles ? 'cursor-default opacity-80' : 'cursor-pointer'
                              } ${
                                isChecked
                                  ? 'bg-blue-50/40 border-blue-200'
                                  : 'bg-white border-slate-200 hover:bg-slate-50'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={isChecked}
                                disabled={selectedRoleId === 'super_admin' || !allowManageRoles}
                                onChange={() => togglePermission(item.key)}
                                className="mt-0.5 w-4 h-4 rounded-sm border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                              />
                              <div className="text-xs">
                                <span className="font-semibold text-slate-800 block">{item.label}</span>
                                <span className="text-[10px] text-slate-400 font-mono">{item.key}</span>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 3: DOCTORS & SPECIALISTS                                              */}
      {/* ========================================================================= */}
      {requestedTab === 'doctors' && canAccessView(currentUser, 'users-doctors') && (
        <div className="space-y-6">
          <div className="flex items-center justify-between bg-white p-4 rounded-xl border border-slate-200 shadow-2xs">
            <div>
              <h3 className="text-sm font-bold text-slate-900 tracking-tight">
                {isBn ? 'ডাক্তার ও কনসালট্যান্ট তালিকা' : 'Clinical Doctors & Specialist Profiles'}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                BMDC registration numbers, consultation & follow-up fees, digital signature authorizations
              </p>
            </div>
            {allowCreateStaff && (
              <button
                type="button"
                onClick={openAddModal}
                className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs rounded-xl shadow-xs transition-colors cursor-pointer flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{isBn ? 'নতুন ডাক্তার যুক্ত করুন' : 'Add Specialist'}</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {doctorList.map((doc) => (
              <div
                key={doc.id}
                className="bg-white rounded-xl border border-slate-200 shadow-2xs p-5 space-y-4 hover:border-blue-300 transition-all"
              >
                {/* Header */}
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-full bg-blue-100 text-blue-700 border-2 border-blue-200 flex items-center justify-center font-bold text-base shrink-0">
                      {doc.name.charAt(doc.name.startsWith('Dr.') ? 4 : 0)}
                    </div>
                    <div>
                      <h4 className="font-bold text-sm text-slate-900">{doc.name}</h4>
                      {doc.nameBn && <p className="text-xs text-slate-500 font-normal">{doc.nameBn}</p>}
                      <span className="inline-flex items-center gap-1 text-[10px] text-emerald-700 font-semibold bg-emerald-50 px-2 py-0.5 rounded-sm border border-emerald-200 mt-1">
                        <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                        {doc.bmdcRegNo || 'BMDC Verified'}
                      </span>
                    </div>
                  </div>

                  {allowUpdateStaff && (
                    <button
                      type="button"
                      onClick={() => openEditModal(doc)}
                      className="p-1 text-slate-400 hover:text-blue-600 rounded-md hover:bg-blue-50 cursor-pointer"
                      title="Edit Doctor Settings"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {/* Details */}
                <div className="text-xs space-y-2 border-t border-slate-100 pt-3 text-slate-600">
                  <p className="flex items-center justify-between">
                    <span className="text-slate-400">Specialization:</span>
                    <span className="font-semibold text-slate-800 text-right truncate max-w-[180px]">
                      {doc.specialization || 'Consultant Dermatologist'}
                    </span>
                  </p>
                  <p className="flex items-center justify-between">
                    <span className="text-slate-400">Branch & Suite:</span>
                    <span className="font-semibold text-slate-800 text-right truncate max-w-[180px]">
                      {doc.branchName.split(' ')[0]} • {doc.roomNumber || 'Room 201'}
                    </span>
                  </p>
                  <p className="flex items-center justify-between">
                    <span className="text-slate-400">New Consultation:</span>
                    <span className="font-mono font-bold text-slate-900">৳ {doc.consultationFeeBDT ?? 0}</span>
                  </p>
                  <p className="flex items-center justify-between">
                    <span className="text-slate-400">Follow-up Fee:</span>
                    <span className="font-mono font-bold text-slate-900">৳ {doc.followUpFeeBDT ?? 0}</span>
                  </p>
                </div>

                {/* Digital Signature & Shift Footnote */}
                <div className="border-t border-slate-100 pt-3 flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-1.5 text-slate-600">
                    <FileSignature className="w-3.5 h-3.5 text-blue-600" />
                    <span className="text-[11px] font-medium">Digital Signature Active</span>
                  </span>
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-slate-100 text-slate-700">
                    {formatShiftLabel(doc.shift)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 4: THERAPISTS & DUTY ROSTER                                           */}
      {/* ========================================================================= */}
      {requestedTab === 'roster' && canAccessView(currentUser, 'users-roster') && (
        <div className="space-y-6">
          {/* Certified Therapists Machine Credentials Summary */}
          <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-2xs space-y-3">
            <h3 className="text-sm font-bold text-slate-900 tracking-tight flex items-center gap-2">
              <Award className="w-4 h-4 text-purple-600" />
              <span>Certified Laser & Energy Device Therapists</span>
            </h3>
            <p className="text-xs text-slate-500">
              Only certified therapists with authorized machine credentials can execute energy-based skin treatments and deduct package sessions.
            </p>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2">
              {therapistList.map((th) => (
                <div key={th.id} className="p-3 rounded-lg border border-purple-100 bg-purple-50/30 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="w-7 h-7 rounded-full bg-purple-100 text-purple-700 font-bold text-xs flex items-center justify-center">
                        {th.name.charAt(0)}
                      </div>
                      <div>
                        <p className="font-bold text-xs text-slate-900">{th.name}</p>
                        <p className="text-[10px] text-slate-500">{th.branchName.split(' ')[0]} Center</p>
                      </div>
                    </div>
                    <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-purple-100 text-purple-700 uppercase">
                      {formatShiftLabel(th.shift)}
                    </span>
                  </div>

                  {/* Certifications Tags */}
                  <div className="flex flex-wrap gap-1 pt-1">
                    {(th.certifications && th.certifications.length > 0
                      ? th.certifications
                      : ['HydraFacial MD Certified', 'Q-Switch Laser Specialist', 'Fractional CO2 Operator']
                    ).map((cert, idx) => (
                      <span
                        key={idx}
                        className="text-[10px] font-semibold bg-white border border-purple-200 text-purple-800 px-2 py-0.5 rounded-md"
                      >
                        ✓ {cert}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Duty Roster Schedule */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-2xs p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 tracking-tight">
                  {isBn ? 'দৈনিক ডিউটি রোস্টার গ্রিড' : 'Daily Shift & Room Allocation Roster'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Treatment suite allocation, supervisor doctor assignments, and morning/evening shift coverage
                </p>
              </div>

              <div className="flex items-center gap-2.5">
                <input
                  type="date"
                  value={rosterDate}
                  onChange={(e) => setRosterDate(e.target.value)}
                  className="text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-700"
                />

                <select
                  value={rosterBranch}
                  onChange={(e) => setRosterBranch(e.target.value)}
                  className="text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-700"
                >
                  <option value="all">All Branches</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>

                {allowManageRoster && (
                  <button
                    type="button"
                    onClick={() => setIsRosterModalOpen(true)}
                    className="px-3 py-1.5 bg-cyan-600 hover:bg-cyan-700 text-white font-semibold text-xs rounded-xl shadow-xs transition-colors cursor-pointer flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Assign Shift</span>
                  </button>
                )}
              </div>
            </div>

            {/* Roster Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider text-[11px]">
                  <tr>
                    <th className="py-2.5 px-3">Staff Name</th>
                    <th className="py-2.5 px-3">Role</th>
                    <th className="py-2.5 px-3">Clinic Branch</th>
                    <th className="py-2.5 px-3">Date</th>
                    <th className="py-2.5 px-3">Shift Timing</th>
                    <th className="py-2.5 px-3">Assigned Room / Suite</th>
                    <th className="py-2.5 px-3">Supervising Doctor / Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {filteredRosters.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-slate-400">
                        No duty roster entries found for the selected date.
                      </td>
                    </tr>
                  ) : (
                    filteredRosters.map((rst) => (
                      <tr key={rst.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3 px-3 font-semibold text-slate-900">{rst.staffName}</td>
                        <td className="py-3 px-3">
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-sm uppercase ${
                              rst.role === 'doctor'
                                ? 'bg-blue-50 text-blue-700'
                                : 'bg-purple-50 text-purple-700'
                            }`}
                          >
                            {rst.role}
                          </span>
                        </td>
                        <td className="py-3 px-3 font-medium text-slate-600">{rst.branchName}</td>
                        <td className="py-3 px-3 font-mono text-slate-600">{rst.date}</td>
                        <td className="py-3 px-3">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                              rst.shift === 'off'
                                ? 'bg-slate-100 text-slate-500'
                                : 'bg-blue-50 text-blue-700 border border-blue-200'
                            }`}
                          >
                            {formatShiftLabel(rst.shift)}
                          </span>
                        </td>
                        <td className="py-3 px-3 font-medium text-slate-800">{rst.roomNumber || 'General Suite'}</td>
                        <td className="py-3 px-3 text-slate-600">
                          {rst.assignedDoctorName && (
                            <span className="font-semibold text-blue-700 block">
                              Supervisor: {rst.assignedDoctorName}
                            </span>
                          )}
                          <span className="text-[11px] text-slate-500">{rst.notes || '—'}</span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 5: LOGIN & SECURITY AUDIT                                             */}
      {/* ========================================================================= */}
      {requestedTab === 'security' && allowViewSecurityLogs && (
        <div className="space-y-6">
          {/* Security Governance Rules */}
          <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-2xs space-y-4">
            <h3 className="text-sm font-bold text-slate-900 tracking-tight flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-cyan-600" />
              <span>Clinic Security Policies & Access Controls</span>
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-800">Two-Factor Authentication</span>
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-sm bg-emerald-100 text-emerald-800">
                    ENFORCED
                  </span>
                </div>
                <p className="text-[11px] text-slate-500">
                  Mandatory OTP verification for Doctors, Super Admin, and Accounts Executive.
                </p>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-800">Cashier Discount Limit</span>
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-sm bg-cyan-100 text-cyan-800">
                    MAX 5%
                  </span>
                </div>
                <p className="text-[11px] text-slate-500">
                  Discounts exceeding 5% require Manager OTP clearance or Super Admin override.
                </p>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-800">Session Auto-Lock</span>
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-sm bg-slate-200 text-slate-800">
                    15 MINS
                  </span>
                </div>
                <p className="text-[11px] text-slate-500">
                  Inactivity locks Doctor consultation iPad and POS terminal to prevent unauthorized record access.
                </p>
              </div>
            </div>
          </div>

          {/* Audit Logs Table */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-2xs p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 tracking-tight">
                  {isBn ? 'নিরাপত্তা ও অ্যাকশন অডিট লগ' : 'Real-Time Security & Action Audit Trail'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Immutable log of staff logins, password resets, role overrides and data exports
                </p>
              </div>

              <span className="text-xs font-semibold text-slate-500">
                Total Logs: <span className="font-bold text-slate-900">{securityLogs.length}</span>
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider text-[11px]">
                  <tr>
                    <th className="py-2.5 px-3">Timestamp</th>
                    <th className="py-2.5 px-3">User & Role</th>
                    <th className="py-2.5 px-3">Action</th>
                    <th className="py-2.5 px-3">IP & Terminal</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700 font-mono text-[11px]">
                  {securityLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50/80 transition-colors">
                      {/* Timestamp */}
                      <td className="py-3 px-3 text-slate-500 whitespace-nowrap">
                        {new Date(log.timestamp).toLocaleString('en-GB', {
                          day: '2-digit',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </td>

                      {/* User & Role */}
                      <td className="py-3 px-3 font-sans">
                        <span className="font-semibold text-slate-900 block">{log.userName}</span>
                        <span className="text-[10px] text-slate-500 font-bold uppercase">{log.role}</span>
                      </td>

                      {/* Action */}
                      <td className="py-3 px-3">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-sm font-bold text-[10px] tracking-wider ${
                            log.action === 'LOGIN'
                              ? 'bg-blue-50 text-blue-700'
                              : log.action === 'ROLE_CHANGED'
                              ? 'bg-amber-50 text-amber-700'
                              : log.action === 'PASSWORD_RESET'
                              ? 'bg-purple-50 text-purple-700'
                              : log.action === 'PERMISSION_OVERRIDE'
                              ? 'bg-rose-50 text-rose-700'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {log.action}
                        </span>
                      </td>

                      {/* IP & Terminal */}
                      <td className="py-3 px-3 text-slate-600">
                        <span className="font-bold text-slate-800 block">{log.ipAddress}</span>
                        <span className="text-[10px] text-slate-400 font-sans">{log.deviceInfo}</span>
                      </td>

                      {/* Status */}
                      <td className="py-3 px-3">
                        <span
                          className={`inline-flex items-center gap-1 font-bold text-[10px] uppercase ${
                            log.status === 'success'
                              ? 'text-emerald-700'
                              : log.status === 'flagged'
                              ? 'text-rose-700'
                              : 'text-amber-700'
                          }`}
                        >
                          {log.status === 'success' && <CheckCircle2 className="w-3 h-3 text-emerald-600" />}
                          {log.status === 'flagged' && <AlertTriangle className="w-3 h-3 text-rose-600" />}
                          <span>{log.status}</span>
                        </span>
                      </td>

                      {/* Details */}
                      <td className="py-3 px-3 font-sans text-slate-600 max-w-[280px] truncate">
                        {log.details}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 6: 300+ EMPLOYEE ID VERIFICATION DIRECTORY (STAFF OWN / REFER)        */}
      {/* ========================================================================= */}
      {requestedTab === 'directory' && canAccessView(currentUser, 'users-staff') && (
        <div className="space-y-4">
          {/* Summary Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs">
              <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Total Listed IDs</p>
              <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">{staffDirectory.length}</p>
            </div>
            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs">
              <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Active Eligible</p>
              <p className="text-2xl font-bold text-emerald-700 mt-1 tabular-nums">
                {staffDirectory.filter((e) => e.status === 'active').length}
              </p>
            </div>
            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs">
              <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Inactive / Blocked</p>
              <p className="text-2xl font-bold text-rose-700 mt-1 tabular-nums">
                {staffDirectory.filter((e) => e.status !== 'active').length}
              </p>
            </div>
            <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs">
              <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Discounts Used This Month</p>
              <p className="text-2xl font-bold text-blue-700 mt-1 tabular-nums">
                {staffDirectory.reduce((s, e) => s + (e.ownUsedThisMonth || 0) + (e.referUsedThisMonth || 0), 0)}
              </p>
            </div>
          </div>

          {/* Search & Actions Bar */}
          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-1 flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={directorySearch}
                  onChange={(e) => setDirectorySearch(e.target.value)}
                  placeholder={isBn ? 'Employee ID, নাম, বিভাগ বা ব্রাঞ্চ খুঁজুন...' : 'Search Employee ID, name, department, phone, or branch...'}
                  className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500 focus:bg-white"
                />
              </div>
              <select
                value={directoryStatusFilter}
                onChange={(e) => setDirectoryStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
                className="px-3 py-2 text-xs font-semibold bg-white border border-slate-200 rounded-lg text-slate-700 cursor-pointer"
              >
                <option value="all">All Status</option>
                <option value="active">Active Only</option>
                <option value="inactive">Inactive Only</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadSampleCsv}
                className="px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Sample CSV</span>
              </button>
              <button
                type="button"
                onClick={fetchStaffDirectory}
                disabled={isLoadingDirectory}
                className="px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoadingDirectory ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
              {allowUpdateStaff && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setBulkCsvText('');
                      setIsBulkImportOpen(true);
                    }}
                    className="px-3.5 py-2 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-xl flex items-center gap-1.5 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Bulk Import (300+ CSV)</span>
                  </button>
                  <button
                    type="button"
                    onClick={openAddDirectoryModal}
                    className="px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-xl flex items-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Employee ID</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Employee Directory Table */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider text-[11px]">
                  <tr>
                    <th className="py-3 px-4">Employee ID</th>
                    <th className="py-3 px-4">Full Name</th>
                    <th className="py-3 px-4">Department & Role</th>
                    <th className="py-3 px-4">Branch & Phone</th>
                    <th className="py-3 px-4 text-center">Monthly Usage (Own / Refer)</th>
                    <th className="py-3 px-4">Status</th>
                    {allowUpdateStaff && <th className="py-3 px-4 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {filteredDirectory.length === 0 ? (
                    <tr>
                      <td colSpan={allowUpdateStaff ? 7 : 6} className="py-10 text-center text-slate-500">
                        {staffDirectory.length === 0
                          ? 'No employee IDs uploaded yet. Use "Bulk Import (300+ CSV)" or "Add Employee ID" to load staff verification records.'
                          : 'No employee records match your current search or filter.'}
                      </td>
                    </tr>
                  ) : (
                    filteredDirectory.map((emp) => (
                      <tr key={emp.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-2.5 px-4 font-mono font-bold text-slate-900 whitespace-nowrap">
                          {emp.employeeId}
                        </td>
                        <td className="py-2.5 px-4 font-semibold text-slate-900">
                          {emp.fullName}
                        </td>
                        <td className="py-2.5 px-4 text-slate-600">
                          <span className="font-medium text-slate-800">{emp.department || '—'}</span>
                          {emp.designation && (
                            <span className="block text-[11px] text-slate-500">{emp.designation}</span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-slate-600">
                          <span>{emp.branchName || 'All Branches'}</span>
                          {emp.phone && (
                            <span className="block text-[11px] font-mono text-slate-500">{emp.phone}</span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-center font-mono tabular-nums">
                          <span className="text-emerald-700 font-semibold">Own: {emp.ownUsedThisMonth ?? 0}</span>
                          <span className="text-slate-300 mx-1.5">|</span>
                          <span className="text-blue-700 font-semibold">Refer: {emp.referUsedThisMonth ?? 0}</span>
                        </td>
                        <td className="py-2.5 px-4">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                              emp.status === 'active'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-rose-50 text-rose-700 border border-rose-200'
                            }`}
                          >
                            {emp.status}
                          </span>
                        </td>
                        {allowUpdateStaff && (
                          <td className="py-2.5 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openEditDirectoryModal(emp)}
                                className="p-1.5 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded-md cursor-pointer"
                                title="Edit Employee"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleDirectoryStatus(emp)}
                                className={`p-1.5 rounded-md cursor-pointer ${
                                  emp.status === 'active'
                                    ? 'text-slate-500 hover:text-amber-600 hover:bg-amber-50'
                                    : 'text-slate-500 hover:text-emerald-600 hover:bg-emerald-50'
                                }`}
                                title={emp.status === 'active' ? 'Deactivate ID' : 'Activate ID'}
                              >
                                {emp.status === 'active' ? <UserX className="w-3.5 h-3.5" /> : <UserCheck className="w-3.5 h-3.5" />}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteDirectoryEmployee(emp)}
                                className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-md cursor-pointer"
                                title="Delete Employee ID"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: BULK IMPORT 300+ EMPLOYEE IDs (CSV / EXCEL PASTE)                  */}
      {/* ========================================================================= */}
      {isBulkImportOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-2xl w-full shadow-2xl border border-slate-200 overflow-hidden my-8">
            <div className="flex items-center justify-between p-5 border-b border-slate-100 bg-slate-50">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center">
                  <FileSpreadsheet className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-base text-slate-900">Bulk Import Employee IDs (300+)</h3>
                  <p className="text-[11px] text-slate-500">
                    Upload a CSV file or paste rows directly from Excel / Google Sheets
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsBulkImportOpen(false)}
                className="text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="p-6 space-y-4 max-h-[80vh] overflow-y-auto text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200">
                <label className="inline-flex items-center gap-2 px-3 py-1.5 bg-white border border-slate-300 rounded-lg font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer">
                  <Upload className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Choose CSV / TSV File</span>
                  <input
                    type="file"
                    accept=".csv,.tsv,.txt"
                    onChange={handleBulkCsvFile}
                    className="hidden"
                  />
                </label>
                <button
                  type="button"
                  onClick={handleDownloadSampleCsv}
                  className="text-blue-600 hover:underline font-semibold cursor-pointer"
                >
                  Download Sample CSV Template
                </button>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1.5">
                  Paste CSV or Excel Rows (Columns: employee_id, full_name, department, designation, phone, branch_name, status)
                </label>
                <textarea
                  rows={8}
                  value={bulkCsvText}
                  onChange={(e) => setBulkCsvText(e.target.value)}
                  placeholder={'employee_id,full_name,department,designation,phone,branch_name,status\nEMP-1001,Nusrat Jahan,Dermatology,Consultant,+8801711000101,Shantinagar,active'}
                  className="w-full p-3 rounded-xl border border-slate-200 font-mono text-[11px] bg-slate-50 focus:bg-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>

              {parsedBulkRows.length > 0 && (
                <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 space-y-2">
                  <p className="font-bold text-emerald-900">
                    Ready to import {parsedBulkRows.length} employee record{parsedBulkRows.length === 1 ? '' : 's'}
                    {parsedBulkRows.length > 2000 ? ' (first 2,000 will be processed per batch)' : ''}
                  </p>
                  <div className="max-h-32 overflow-y-auto bg-white rounded-lg border border-emerald-100 divide-y divide-slate-100">
                    {parsedBulkRows.slice(0, 6).map((r, idx) => (
                      <div key={idx} className="px-2.5 py-1.5 flex items-center justify-between text-[11px]">
                        <span className="font-mono font-bold text-slate-800">{r.employeeId}</span>
                        <span className="font-medium text-slate-700">{r.fullName}</span>
                        <span className="text-slate-500">{r.department || r.branchName || r.status}</span>
                      </div>
                    ))}
                    {parsedBulkRows.length > 6 && (
                      <div className="px-2.5 py-1 text-[10px] text-slate-400 text-center">
                        + {parsedBulkRows.length - 6} more rows
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsBulkImportOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isImportingBulk || parsedBulkRows.length === 0}
                  onClick={handleSubmitBulkImport}
                  className="px-5 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 rounded-xl shadow-xs cursor-pointer"
                >
                  {isImportingBulk ? 'Importing...' : `Import ${parsedBulkRows.length} Employee IDs`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: ADD / EDIT SINGLE EMPLOYEE DIRECTORY ENTRY                         */}
      {/* ========================================================================= */}
      {isDirectoryModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-lg w-full shadow-2xl border border-slate-200 overflow-hidden my-8">
            <div className="flex items-center justify-between p-5 border-b border-slate-100 bg-slate-50">
              <h3 className="font-bold text-base text-slate-900">
                {editingDirectoryEmp ? 'Edit Employee ID Record' : 'Add Employee ID to Directory'}
              </h3>
              <button
                type="button"
                onClick={() => setIsDirectoryModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>
            <form onSubmit={handleSaveDirectoryEmployee} className="p-6 space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Employee ID *</label>
                  <input
                    type="text"
                    required
                    value={directoryForm.employeeId}
                    onChange={(e) => setDirectoryForm({ ...directoryForm, employeeId: e.target.value })}
                    placeholder="e.g. EMP-1001"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono uppercase"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Full Name *</label>
                  <input
                    type="text"
                    required
                    value={directoryForm.fullName}
                    onChange={(e) => setDirectoryForm({ ...directoryForm, fullName: e.target.value })}
                    placeholder="Staff full name"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Department</label>
                  <input
                    type="text"
                    value={directoryForm.department}
                    onChange={(e) => setDirectoryForm({ ...directoryForm, department: e.target.value })}
                    placeholder="e.g. Clinical / Front Desk"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Designation</label>
                  <input
                    type="text"
                    value={directoryForm.designation}
                    onChange={(e) => setDirectoryForm({ ...directoryForm, designation: e.target.value })}
                    placeholder="e.g. Laser Therapist"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Phone</label>
                  <input
                    type="text"
                    value={directoryForm.phone}
                    onChange={(e) => setDirectoryForm({ ...directoryForm, phone: e.target.value })}
                    placeholder="+8801..."
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Branch</label>
                  <input
                    type="text"
                    value={directoryForm.branchName}
                    onChange={(e) => setDirectoryForm({ ...directoryForm, branchName: e.target.value })}
                    placeholder="e.g. Shantinagar"
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Status</label>
                <select
                  value={directoryForm.status}
                  onChange={(e) => setDirectoryForm({ ...directoryForm, status: e.target.value as 'active' | 'inactive' })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="active">Active (Eligible for Staff Discount)</option>
                  <option value="inactive">Inactive (Blocked)</option>
                </select>
              </div>
              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsDirectoryModalOpen(false)}
                  className="px-4 py-2 font-semibold text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingDirectoryEmp}
                  className="px-5 py-2 font-bold text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 rounded-xl cursor-pointer"
                >
                  {isSavingDirectoryEmp ? 'Saving...' : 'Save Employee ID'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 1: ADD / EDIT STAFF MEMBER                                          */}
      {/* ========================================================================= */}
      {isAddStaffOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-xl w-full shadow-2xl border border-slate-200 overflow-hidden my-8">
            <div className="flex items-center justify-between p-5 border-b border-slate-100 bg-slate-50">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center font-bold">
                  {editingUser ? <Edit2 className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                </div>
                <h3 className="font-bold text-base text-slate-900">
                  {editingUser ? (isBn ? 'স্টাফ প্রোফাইল এডিট' : 'Edit Staff Profile') : isBn ? 'নতুন স্টাফ নিবন্ধন' : 'Register New Staff Member'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsAddStaffOpen(false)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-md cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveStaff} className="p-6 space-y-4 max-h-[80vh] overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Full Name */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Full Name (English) *
                  </label>
                  <input
                    type="text"
                    required
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    placeholder="e.g. Dr. Sabrina Mostafa"
                    className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                {/* Name Bangla */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Name (বাংলা)
                  </label>
                  <input
                    type="text"
                    value={formData.nameBn}
                    onChange={(e) => setFormData({ ...formData, nameBn: e.target.value })}
                    placeholder="e.g. ডাঃ সাবরিনা মোস্তফা"
                    className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                {/* Employee ID */}
                <div className={editingUser ? 'sm:col-span-2' : ''}>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {isBn ? 'এমপ্লয়ি আইডি (Employee ID) *' : 'Employee ID (Used for Staff Login) *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={formData.employeeId}
                    onChange={(e) => setFormData({ ...formData, employeeId: e.target.value.toUpperCase() })}
                    placeholder={isBn ? 'এমপ্লয়ি আইডি লিখুন (যেমন: 2404)' : 'Enter existing Employee ID (e.g. 2404)'}
                    className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 focus:ring-2 focus:ring-blue-500 font-mono uppercase tracking-wider"
                  />
                </div>

                {/* Default Initial Password (only when registering new staff) */}
                {!editingUser && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {isBn ? 'প্রাথমিক পাসওয়ার্ড (ডিফল্ট: 123456) *' : 'Initial Password (Default: 123456) *'}
                    </label>
                    <div className="relative">
                      <input
                        type={showStaffPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        value={formData.password}
                        onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                        placeholder="123456"
                        className="w-full text-xs border border-slate-200 rounded-lg pl-3 pr-9 py-2 focus:ring-2 focus:ring-blue-500 font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setShowStaffPassword((p) => !p)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
                        aria-label={showStaffPassword ? 'Hide password' : 'Show password'}
                      >
                        {showStaffPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                )}

                {/* Email */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Email Address *
                  </label>
                  <input
                    type="email"
                    required
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    placeholder="staff@suoxiclinic.com"
                    className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                {/* Phone */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Mobile Phone (+880) *
                  </label>
                  <input
                    type="tel"
                    required
                    value={formData.phone}
                    onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                    placeholder="+88017XXXXXXXX"
                    className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 focus:ring-2 focus:ring-blue-500 font-mono"
                  />
                </div>

                {/* Role */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Designated Clinic Role *
                  </label>
                  <select
                    value={formData.role}
                    onChange={(e) => setFormData({ ...formData, role: e.target.value as UserRole })}
                    className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 bg-white focus:ring-2 focus:ring-blue-500"
                  >
                    {roles.length === 0 ? (
                      <option value={formData.role}>{formData.role}</option>
                    ) : (
                      roles.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))
                    )}
                  </select>
                </div>

                {/* Branch */}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Base Branch Center *
                  </label>
                  <select
                    value={formData.branchId || activeBranchId || branches[0]?.id || ''}
                    onChange={(e) => setFormData({ ...formData, branchId: e.target.value })}
                    className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 bg-white focus:ring-2 focus:ring-blue-500"
                  >
                    {branches.length === 0 ? (
                      <option value="">No branches configured</option>
                    ) : (
                      branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name} ({b.code})
                        </option>
                      ))
                    )}
                  </select>
                </div>
              </div>

              {/* Conditional: If Doctor */}
              {formData.role === 'doctor' && (
                <div className="p-3.5 bg-blue-50/50 rounded-xl border border-blue-100 space-y-3">
                  <span className="text-xs font-bold text-blue-900 flex items-center gap-1.5">
                    <Stethoscope className="w-3.5 h-3.5" /> Doctor & Clinical Setup
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        BMDC Reg. Number
                      </label>
                      <input
                        type="text"
                        value={formData.bmdcRegNo}
                        onChange={(e) => setFormData({ ...formData, bmdcRegNo: e.target.value })}
                        placeholder="e.g. BMDC-A-70112"
                        className="w-full text-xs border border-slate-200 rounded-lg px-3 py-1.5 bg-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Specialization & Degrees
                      </label>
                      <input
                        type="text"
                        value={formData.specialization}
                        onChange={(e) => setFormData({ ...formData, specialization: e.target.value })}
                        placeholder="MBBS, DDV, Aesthetic Fellow"
                        className="w-full text-xs border border-slate-200 rounded-lg px-3 py-1.5 bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        New Consultation Fee (BDT)
                      </label>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        value={formData.consultationFeeBDT}
                        onChange={(e) => {
                          const raw = e.target.value;
                          const parsed = raw === '' ? 0 : Math.max(0, Number(raw));
                          setFormData({
                            ...formData,
                            consultationFeeBDT: Number.isFinite(parsed) ? parsed : 0,
                          });
                        }}
                        className="w-full text-xs border border-slate-200 rounded-lg px-3 py-1.5 bg-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Follow-up Fee (BDT)
                      </label>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        value={formData.followUpFeeBDT}
                        onChange={(e) => {
                          const raw = e.target.value;
                          const parsed = raw === '' ? 0 : Math.max(0, Number(raw));
                          setFormData({
                            ...formData,
                            followUpFeeBDT: Number.isFinite(parsed) ? parsed : 0,
                          });
                        }}
                        className="w-full text-xs border border-slate-200 rounded-lg px-3 py-1.5 bg-white font-mono"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Conditional: If Therapist */}
              {formData.role === 'therapist' && (
                <div className="p-3.5 bg-purple-50/50 rounded-xl border border-purple-100 space-y-3">
                  <span className="text-xs font-bold text-purple-900 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5" /> Laser & Energy Device Certifications
                  </span>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    {[
                      'HydraFacial MD Certified',
                      'Q-Switch Laser Specialist',
                      'Fractional CO2 Operator',
                      'HIFU Ultra-lift',
                      'Morpheus8 RF Certified',
                      'Chemical Peel Specialist',
                    ].map((cert) => {
                      const isSelected = formData.certifications?.includes(cert);
                      return (
                        <label
                          key={cert}
                          className="flex items-center gap-2 p-2 bg-white rounded-md border border-purple-100 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => {
                              const curr = formData.certifications || [];
                              setFormData({
                                ...formData,
                                certifications: isSelected
                                  ? curr.filter((c) => c !== cert)
                                  : [...curr, cert],
                              });
                            }}
                            className="rounded-sm text-purple-600 focus:ring-purple-500"
                          />
                          <span className="text-[11px] font-medium text-slate-800">{cert}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Shift and Room Number */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Primary Duty Shift
                  </label>
                  <select
                    value={formData.shift}
                    onChange={(e) => setFormData({ ...formData, shift: e.target.value as any })}
                    className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2 bg-white"
                  >
                    <option value="full_day">Full Day (8:00 AM - 8:00 PM)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Consultation Room / Laser Suite
                  </label>
                  <input
                    type="text"
                    value={formData.roomNumber}
                    onChange={(e) => setFormData({ ...formData, roomNumber: e.target.value })}
                    placeholder="e.g. Room 201 (Laser Suite A)"
                    className="w-full text-xs border border-slate-200 rounded-lg px-3 py-2"
                  />
                </div>
              </div>

              {/* Assistant Evaluation Picker Inclusion Toggle */}
              <label className="flex items-start gap-3 p-3 rounded-xl border border-emerald-200/80 bg-emerald-50/40 cursor-pointer hover:bg-emerald-50/70 transition-colors">
                <input
                  type="checkbox"
                  checked={Boolean(formData.isEvaluationAssistant)}
                  onChange={(e) =>
                    setFormData({ ...formData, isEvaluationAssistant: e.target.checked })
                  }
                  className="mt-0.5 rounded-sm text-emerald-600 focus:ring-emerald-500"
                />
                <div className="text-xs">
                  <div className="font-semibold text-slate-800">
                    {isBn
                      ? 'ডাক্তারের অ্যাসিস্ট্যান্ট মূল্যায়ন তালিকায় রাখুন'
                      : "Include in Doctor's Assistant Evaluation List"}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {isBn
                      ? 'এটি চালু থাকলে ট্রিটমেন্টের পর ডাক্তার এই স্টাফকে অ্যাসিস্ট্যান্ট হিসেবে সিলেক্ট করে মূল্যায়ন নম্বর দিতে পারবেন।'
                      : 'When enabled, doctors can select this staff member for post-treatment assistant evaluation.'}
                  </p>
                </div>
              </label>

              {/* Footer */}
              <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsAddStaffOpen(false)}
                  className="px-4 py-2 border border-slate-200 text-slate-600 text-xs font-semibold rounded-xl hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-gradient-to-r from-blue-600 to-cyan-600 hover:from-blue-700 hover:to-cyan-700 text-white font-semibold text-xs rounded-xl shadow-xs cursor-pointer"
                >
                  {editingUser ? 'Save Updates' : 'Confirm Registration'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 2: TEMPORARY PASSWORD ISSUED MODAL                                  */}
      {/* ========================================================================= */}
      {tempPasswordModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-200 p-6 space-y-4">
            <div className="w-12 h-12 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto">
              <KeyRound className="w-6 h-6" />
            </div>

            <div className="text-center">
              <h3 className="font-bold text-base text-slate-900">Temporary Password Generated</h3>
              <p className="text-xs text-slate-500 mt-1">
                A temporary credential has been issued for <strong>{tempPasswordModal.userName}</strong>. It will expire in 24 hours.
              </p>
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between">
              <span className="font-mono text-base font-bold text-slate-900 tracking-wider">
                {tempPasswordModal.tempPass}
              </span>
              <button
                type="button"
                onClick={() => copyToClipboard(tempPasswordModal.tempPass)}
                className="flex items-center gap-1 px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg text-xs font-semibold text-slate-700 cursor-pointer"
              >
                {copiedPass ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedPass ? 'Copied' : 'Copy'}</span>
              </button>
            </div>

            <p className="text-[11px] text-slate-400 text-center">
              The user will be prompted to change their password on first login.
            </p>

            <button
              type="button"
              onClick={() => setTempPasswordModal(null)}
              className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs rounded-xl transition-colors cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 3: SCHEDULE DUTY ROSTER                                             */}
      {/* ========================================================================= */}
      {isRosterModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-200 p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-cyan-600 text-white flex items-center justify-center font-bold">
                  <CalendarIcon className="w-4 h-4" />
                </div>
                <h3 className="font-bold text-base text-slate-900">Assign Duty Shift</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsRosterModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveRoster} className="space-y-3.5 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Select Staff Member *</label>
                <select
                  required
                  value={rosterForm.staffId}
                  onChange={(e) => {
                    const st = users.find((u) => u.id === e.target.value);
                    setRosterForm({
                      ...rosterForm,
                      staffId: e.target.value,
                      branchId: st?.branchId || rosterForm.branchId,
                    });
                  }}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 bg-white"
                >
                  <option value="">-- Choose Doctor or Therapist --</option>
                  {users
                    .filter((u) => ['doctor', 'therapist'].includes(u.role))
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({u.role} - {u.branchName.split(' ')[0]})
                      </option>
                    ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Duty Date *</label>
                  <input
                    type="date"
                    required
                    value={rosterForm.date}
                    onChange={(e) => setRosterForm({ ...rosterForm, date: e.target.value })}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Shift Timing *</label>
                  <select
                    value={rosterForm.shift}
                    onChange={(e) => setRosterForm({ ...rosterForm, shift: e.target.value as any })}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 bg-white"
                  >
                    <option value="full_day">Full Day (8:00 AM - 8:00 PM)</option>
                    <option value="off">Off Duty / Leave</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Treatment Suite / Room</label>
                <input
                  type="text"
                  value={rosterForm.roomNumber}
                  onChange={(e) => setRosterForm({ ...rosterForm, roomNumber: e.target.value })}
                  placeholder="Treatment Suite 1, Laser Room B"
                  className="w-full border border-slate-200 rounded-lg px-3 py-2"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Supervising Doctor</label>
                <select
                  value={rosterForm.assignedDoctorName}
                  onChange={(e) => setRosterForm({ ...rosterForm, assignedDoctorName: e.target.value })}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 bg-white"
                >
                  <option value="">None / Independent</option>
                  {doctorList.map((d) => (
                    <option key={d.id} value={d.name}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Shift Operational Notes</label>
                <input
                  type="text"
                  value={rosterForm.notes}
                  onChange={(e) => setRosterForm({ ...rosterForm, notes: e.target.value })}
                  placeholder="e.g. Assigned to HydraFacial MD & Carbon Laser cases"
                  className="w-full border border-slate-200 rounded-lg px-3 py-2"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsRosterModalOpen(false)}
                  className="px-4 py-2 border border-slate-200 text-slate-600 rounded-xl hover:bg-slate-50 cursor-pointer font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-cyan-600 hover:bg-cyan-700 text-white font-semibold rounded-xl shadow-xs cursor-pointer"
                >
                  Confirm Shift
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 4: CREATE / EDIT CUSTOM ROLE                                        */}
      {/* ========================================================================= */}
      {isRoleModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-200 overflow-hidden">
            <div className="flex items-center justify-between p-5 border-b border-slate-100 bg-slate-50">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center font-bold">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <h3 className="font-bold text-base text-slate-900">
                  {editingRole ? 'Edit Clinic Role' : 'Create Custom Role'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsRoleModalOpen(false);
                  setEditingRole(null);
                }}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-md cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveRoleMeta} className="p-6 space-y-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Role Name *</label>
                <input
                  type="text"
                  required
                  value={roleForm.name}
                  onChange={(e) => setRoleForm({ ...roleForm, name: e.target.value })}
                  placeholder="e.g. Senior Aesthetic Nurse"
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 focus:ring-2 focus:ring-blue-500"
                />
              </div>

              {!editingRole && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Role Identifier (Optional)
                  </label>
                  <input
                    type="text"
                    value={roleForm.id}
                    onChange={(e) => setRoleForm({ ...roleForm, id: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') })}
                    placeholder="Auto-generated from name (e.g. senior_aesthetic_nurse)"
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 font-mono text-[11px] focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              )}

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Description</label>
                <textarea
                  rows={2}
                  value={roleForm.description}
                  onChange={(e) => setRoleForm({ ...roleForm, description: e.target.value })}
                  placeholder="Describe the responsibilities and operational scope of this role"
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 focus:ring-2 focus:ring-blue-500"
                />
              </div>

              {!editingRole && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Clone Permissions From (Optional)
                  </label>
                  <select
                    value={roleForm.cloneFromRoleId}
                    onChange={(e) => setRoleForm({ ...roleForm, cloneFromRoleId: e.target.value })}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 bg-white focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="">Start with empty permissions</option>
                    {roles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    setIsRoleModalOpen(false);
                    setEditingRole(null);
                  }}
                  className="px-4 py-2 border border-slate-200 text-slate-600 rounded-xl hover:bg-slate-50 cursor-pointer font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingRoleMeta}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold rounded-xl shadow-xs cursor-pointer"
                >
                  {isSavingRoleMeta ? 'Saving...' : editingRole ? 'Save Role' : 'Create Role'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 5: DELETE CUSTOM ROLE CONFIRMATION                                  */}
      {/* ========================================================================= */}
      {rolePendingDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-200 p-6 space-y-4">
            <div className="w-12 h-12 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <div className="text-center space-y-1.5">
              <h3 className="font-bold text-base text-slate-900">Delete Custom Role</h3>
              <p className="text-xs text-slate-500">
                Are you sure you want to permanently delete{' '}
                <strong className="text-slate-800">{rolePendingDelete.name}</strong>?
              </p>
              {rolePendingDelete.userCount > 0 && (
                <p className="text-[11px] font-semibold text-rose-600 bg-rose-50 border border-rose-200 rounded-lg p-2">
                  {rolePendingDelete.userCount} staff member(s) are currently assigned to this role. Reassign them before deleting.
                </p>
              )}
            </div>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setRolePendingDelete(null)}
                className="flex-1 py-2 border border-slate-200 text-slate-600 text-xs font-semibold rounded-xl hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeletingRole}
                onClick={handleConfirmDeleteRole}
                className="flex-1 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-semibold rounded-xl cursor-pointer"
              >
                {isDeletingRole ? 'Deleting...' : 'Delete Role'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 6: PER-USER PERMISSION OVERRIDES                                    */}
      {/* ========================================================================= */}
      {overrideTargetUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-3xl w-full shadow-2xl border border-slate-200 overflow-hidden my-8">
            <div className="flex items-center justify-between p-5 border-b border-slate-100 bg-slate-50">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-indigo-600 text-white flex items-center justify-center font-bold">
                  <SlidersHorizontal className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-base text-slate-900">
                    Individual Permissions: {overrideTargetUser.name}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Base Role:{' '}
                    <span className="font-semibold text-slate-700">
                      {roles.find((r) => r.id === overrideTargetUser.role)?.name || overrideTargetUser.role}
                    </span>{' '}
                    • Override specific permissions for this staff member without altering the role template
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOverrideTargetUser(null)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-md cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 p-1.5 rounded-xl border border-slate-200">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setOverrideTab('menus')}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                      overrideTab === 'menus'
                        ? 'bg-white text-teal-700 shadow-2xs border border-teal-200'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                    <span>{isBn ? 'মেনু ও সাব-মেনু ওভাররাইড' : 'Menu & Sub-Menu Overrides'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setOverrideTab('actions')}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                      overrideTab === 'actions'
                        ? 'bg-white text-indigo-700 shadow-2xs border border-indigo-200'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>{isBn ? 'অ্যাকশন ওভাররাইড' : 'Action Overrides'}</span>
                  </button>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={overrideSearch}
                    onChange={(e) => setOverrideSearch(e.target.value)}
                    placeholder={
                      overrideTab === 'menus'
                        ? 'Search sidebar menu or sub-menu...'
                        : 'Search permissions to allow or deny...'
                    }
                    className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50/50 focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div className="flex items-center gap-2 text-[11px]">
                  <span className="px-2 py-1 rounded-md bg-emerald-50 text-emerald-700 font-semibold border border-emerald-200">
                    +{overrideAllow.length} Allow
                  </span>
                  <span className="px-2 py-1 rounded-md bg-rose-50 text-rose-700 font-semibold border border-rose-200">
                    -{overrideDeny.length} Deny
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setOverrideAllow([]);
                      setOverrideDeny([]);
                    }}
                    className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-md cursor-pointer"
                  >
                    Reset to Role Defaults
                  </button>
                </div>
              </div>

              {isLoadingOverrides ? (
                <div className="py-12 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                  <RefreshCw className="w-4 h-4 animate-spin text-indigo-600" />
                  <span>Loading user permissions...</span>
                </div>
              ) : overrideTab === 'menus' ? (
                <div className="space-y-5 max-h-[52vh] overflow-y-auto pr-1">
                  {filteredOverrideMenuTree.map((group) => (
                    <div key={group.id} className="space-y-2">
                      <div className="text-[11px] font-bold text-slate-700 uppercase tracking-wider border-b border-slate-100 pb-1">
                        {isBn ? group.titleBn : group.title}
                      </div>
                      <div className="space-y-1.5">
                        {group.items.map((item) => {
                          const baseGranted = isMenuViewGranted(
                            overrideData?.rolePermissions || [],
                            item.viewId,
                            overrideTargetUser.role
                          );
                          const state: 'inherited' | 'allow' | 'deny' = overrideAllow.includes(item.key)
                            ? 'allow'
                            : overrideDeny.includes(item.key)
                            ? 'deny'
                            : 'inherited';

                          return (
                            <div
                              key={item.key}
                              className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 rounded-lg border border-slate-200 bg-white"
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-slate-800">
                                  {isBn ? item.labelBn : item.label}
                                </p>
                                <div className="flex items-center gap-2 mt-0.5">
                                  <span className="text-[10px] font-mono text-slate-400">{item.key}</span>
                                  <span
                                    className={`text-[10px] font-semibold px-1.5 py-0.2 rounded-sm ${
                                      baseGranted
                                        ? 'bg-emerald-50 text-emerald-700'
                                        : 'bg-slate-100 text-slate-500'
                                    }`}
                                  >
                                    Role: {baseGranted ? 'Granted' : 'Not Granted'}
                                  </span>
                                </div>
                              </div>

                              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => setUserPermissionState(item.key, 'inherited')}
                                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                                    state === 'inherited'
                                      ? 'bg-white text-slate-900 shadow-2xs'
                                      : 'text-slate-500 hover:text-slate-800'
                                  }`}
                                >
                                  Inherited
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setUserPermissionState(item.key, 'allow')}
                                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                                    state === 'allow'
                                      ? 'bg-emerald-600 text-white shadow-2xs'
                                      : 'text-slate-500 hover:text-emerald-700'
                                  }`}
                                >
                                  Allow
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setUserPermissionState(item.key, 'deny')}
                                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                                    state === 'deny'
                                      ? 'bg-rose-600 text-white shadow-2xs'
                                      : 'text-slate-500 hover:text-rose-700'
                                  }`}
                                >
                                  Deny
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="space-y-5 max-h-[52vh] overflow-y-auto pr-1">
                  {filteredOverrideCatalog.map((module) => (
                    <div key={module.id} className="space-y-2">
                      <div className="text-[11px] font-bold text-slate-700 uppercase tracking-wider border-b border-slate-100 pb-1">
                        {module.category}
                      </div>
                      <div className="space-y-1.5">
                        {module.items.map((item) => {
                          const baseGranted = isPermissionKeyGranted(
                            overrideData?.rolePermissions || [],
                            item.key
                          );
                          const state: 'inherited' | 'allow' | 'deny' = overrideAllow.includes(item.key)
                            ? 'allow'
                            : overrideDeny.includes(item.key)
                            ? 'deny'
                            : 'inherited';

                          return (
                            <div
                              key={item.key}
                              className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 rounded-lg border border-slate-200 bg-white"
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-slate-800">{item.label}</p>
                                <div className="flex items-center gap-2 mt-0.5">
                                  <span className="text-[10px] font-mono text-slate-400">{item.key}</span>
                                  <span
                                    className={`text-[10px] font-semibold px-1.5 py-0.2 rounded-sm ${
                                      baseGranted
                                        ? 'bg-emerald-50 text-emerald-700'
                                        : 'bg-slate-100 text-slate-500'
                                    }`}
                                  >
                                    Role: {baseGranted ? 'Granted' : 'Not Granted'}
                                  </span>
                                </div>
                              </div>

                              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => setUserPermissionState(item.key, 'inherited')}
                                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                                    state === 'inherited'
                                      ? 'bg-white text-slate-900 shadow-2xs'
                                      : 'text-slate-500 hover:text-slate-800'
                                  }`}
                                >
                                  Inherited
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setUserPermissionState(item.key, 'allow')}
                                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                                    state === 'allow'
                                      ? 'bg-emerald-600 text-white shadow-2xs'
                                      : 'text-slate-500 hover:text-emerald-700'
                                  }`}
                                >
                                  Allow
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setUserPermissionState(item.key, 'deny')}
                                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                                    state === 'deny'
                                      ? 'bg-rose-600 text-white shadow-2xs'
                                      : 'text-slate-500 hover:text-rose-700'
                                  }`}
                                >
                                  Deny
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setOverrideTargetUser(null)}
                  className="px-4 py-2 border border-slate-200 text-slate-600 text-xs font-semibold rounded-xl hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isLoadingOverrides || isSavingOverrides}
                  onClick={handleSaveUserOverrides}
                  className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold rounded-xl shadow-xs cursor-pointer flex items-center gap-1.5"
                >
                  {isSavingOverrides ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                  <span>Save User Permissions</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
