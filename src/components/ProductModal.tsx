import React, { useEffect, useState } from "react";
import { X, Upload, Plus, Trash2, Eye, EyeOff } from "lucide-react";
import { BenefitCategory, Product } from "../types";
import {
  adminFetch,
  IMAGE_UPLOAD_ACCEPT,
  isAllowedImageReference,
  normalizeAllowedImageReference,
  readValidatedImageAsDataUrl,
  resolveAdminImageUrl as resolveAllowedAdminImageUrl,
} from "../security";

interface ProductModalProps {
  open: boolean;
  editingProduct: Product | null;
  apiBase: string;
  authToken: string;
  onUnauthorized?: () => void;
  onClose: () => void;
  onSave: (payload: Omit<Product, "id"> & { id?: string }) => Promise<void>;
}

const PRESET_IMAGES = [
  { label: "بانر عسل جاد الرئيسي", value: "hero-banner-1.jpg" },
  { label: "بانر عسل جاد 2", value: "hero-banner-2.jpg" },
  { label: "بانر هدايا عسل جاد", value: "hero-banner-3.jpg" },
  { label: "برطمان عسل طبيعي", value: "HHlahja.jpg" },
  { label: "منحل الزهور", value: "HHkuva1.jpg" },
  { label: "عسل الشمع", value: "HHkuva3.jpg" },
];

const CATEGORY_OPTIONS: { id: BenefitCategory; label: string }[] = [
  { id: "daily", label: "الاستخدام اليومي" },
  { id: "immunity", label: "دعم المناعة" },
  { id: "gifts", label: "هدايا وعبوات خاصة" },
  { id: "raw", label: "منتجات النحل الخام" },
];

export function resolveAdminImageUrl(image: string, apiBase: string): string {
  return resolveAllowedAdminImageUrl(image, apiBase);
}

export default function ProductModal({
  open,
  editingProduct,
  apiBase,
  authToken,
  onUnauthorized,
  onClose,
  onSave,
}: ProductModalProps) {
  const [titleAr, setTitleAr] = useState("");
  const [titleEn, setTitleEn] = useState("");
  const [subtitleAr, setSubtitleAr] = useState("");
  const [subtitleEn, setSubtitleEn] = useState("");
  const [descAr, setDescAr] = useState("");
  const [descEn, setDescEn] = useState("");
  const [priceEgp, setPriceEgp] = useState("250");
  const [stock, setStock] = useState("30");
  const [maxStock, setMaxStock] = useState("60");
  const [badgeAr, setBadgeAr] = useState("طبيعي 100%");
  const [badgeEn, setBadgeEn] = useState("100% Pure");
  const [image, setImage] = useState("hero-banner-1.jpg");
  const [extraImages, setExtraImages] = useState<string[]>([]);
  const [newExtraImageUrl, setNewExtraImageUrl] = useState("");
  const [categories, setCategories] = useState<BenefitCategory[]>(["daily"]);
  const [highlightsArText, setHighlightsArText] = useState("");
  const [highlightsEnText, setHighlightsEnText] = useState("");
  const [active, setActive] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setUploadError("");
    setSaveError("");
    if (editingProduct) {
      setTitleAr(editingProduct.titleAr || "");
      setTitleEn(editingProduct.titleEn || "");
      setSubtitleAr(editingProduct.subtitleAr || "");
      setSubtitleEn(editingProduct.subtitleEn || "");
      setDescAr(editingProduct.descAr || "");
      setDescEn(editingProduct.descEn || "");
      setPriceEgp(String(editingProduct.priceEgp ?? 250));
      setStock(String(editingProduct.stock ?? 0));
      setMaxStock(String(editingProduct.maxStock ?? 60));
      setBadgeAr(editingProduct.badgeAr || "");
      setBadgeEn(editingProduct.badgeEn || "");
      setImage(editingProduct.image || "hero-banner-1.jpg");
      setExtraImages(Array.isArray(editingProduct.images) ? editingProduct.images : []);
      setCategories(editingProduct.categories?.length ? editingProduct.categories : ["daily"]);
      setHighlightsArText((editingProduct.highlightsAr || []).join("\n"));
      setHighlightsEnText((editingProduct.highlightsEn || []).join("\n"));
      setActive(editingProduct.active !== false);
    } else {
      setTitleAr("");
      setTitleEn("");
      setSubtitleAr("السعر للكيلو (1 كجم)");
      setSubtitleEn("Price per 1 kg");
      setDescAr("");
      setDescEn("");
      setPriceEgp("280");
      setStock("40");
      setMaxStock("80");
      setBadgeAr("طبيعي 100%");
      setBadgeEn("100% Pure");
      setImage("hero-banner-1.jpg");
      setExtraImages([]);
      setNewExtraImageUrl("");
      setCategories(["daily"]);
      setHighlightsArText("عسل طبيعي 100%\nخام غير مسخن\nمن مناحل عسل جاد");
      setHighlightsEnText("100% Pure Honey\nRaw & Unheated\nFrom Gad Honey");
      setActive(true);
    }
  }, [editingProduct, open]);

  if (!open) return null;

  const toggleCategory = (cat: BenefitCategory) => {
    setCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
  };

  const uploadImageFile = async (file: File): Promise<string | null> => {
    setUploadError("");
    setUploading(true);
    try {
      const dataUrl = await readValidatedImageAsDataUrl(file);

      const res = await adminFetch(
        `${apiBase}/upload`,
        authToken,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ filename: file.name, dataUrl }),
        },
        onUnauthorized
      );

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setUploadError(err?.error || "فشل رفع الصورة على السيرفر");
        return null;
      }

      const json = await res.json();
      if (typeof json.url !== "string" || !isAllowedImageReference(json.url, apiBase)) {
        setUploadError("أعاد الخادم مسار صورة غير مسموح.");
        return null;
      }
      return json.url;
    } catch (error) {
      setUploadError(
        error instanceof Error
          ? error.message
          : "تعذر رفع الصورة. تأكد أن حجمها أقل من 5 ميجابايت."
      );
      return null;
    } finally {
      setUploading(false);
    }
  };

  const handleMainImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const url = await uploadImageFile(file);
    if (url) setImage(url);
  };

  const handleExtraImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const url = await uploadImageFile(file);
    if (url) setExtraImages((prev) => [...prev, url]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!titleAr.trim()) return;
    setSaveError("");
    setSaving(true);
    try {
      const parsedHighlightsAr = highlightsArText
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      const parsedHighlightsEn = highlightsEnText
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);

      const normalizedImage = normalizeAllowedImageReference(
        image.trim() || "hero-banner-1.jpg",
        apiBase
      );
      const normalizedExtraImages = extraImages
        .map((value) => normalizeAllowedImageReference(value, apiBase))
        .filter((value): value is string => Boolean(value));
      if (!normalizedImage || normalizedExtraImages.length !== extraImages.length) {
        setSaveError(
          "روابط الصور غير مسموحة. ارفع الصورة أو استخدم مسار /uploads/ أو صورة من نفس نطاق المتجر/API."
        );
        return;
      }

      await onSave({
        id: editingProduct?.id,
        titleAr: titleAr.trim(),
        titleEn: titleEn.trim() || titleAr.trim(),
        subtitleAr: subtitleAr.trim() || "السعر للكيلو (1 كجم)",
        subtitleEn: subtitleEn.trim() || "Price per 1 kg",
        descAr: descAr.trim() || "منتج عسل طبيعي خام من مناحل عسل جاد.",
        descEn: descEn.trim() || "Pure raw honey product from Gad Honey apiaries.",
        priceEgp: Math.max(1, Math.round(Number(priceEgp) || 0)),
        stock: Math.max(0, Math.floor(Number(stock) || 0)),
        maxStock: Math.max(1, Math.floor(Number(maxStock) || 1), Math.floor(Number(stock) || 0)),
        badgeAr: badgeAr.trim() || "طبيعي 100%",
        badgeEn: badgeEn.trim() || "100% Pure",
        image: normalizedImage,
        images: normalizedExtraImages,
        categories: categories.length > 0 ? categories : ["daily"],
        highlightsAr: parsedHighlightsAr.length > 0 ? parsedHighlightsAr : ["عسل طبيعي 100%"],
        highlightsEn: parsedHighlightsEn.length > 0 ? parsedHighlightsEn : ["100% Pure Honey"],
        active,
      });
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "تعذر حفظ المنتج");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="product-modal bg-[#FFFDF7] border-2 border-[#E8A317]/60 rounded-2xl max-w-3xl w-full max-h-[92vh] overflow-y-auto shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#E6D5AD] sticky top-0 bg-[#FFFDF7] z-10">
          <h2 className="text-lg font-bold text-[#1F4D2B]">
            {editingProduct ? `تعديل كامل للمنتج: ${editingProduct.titleAr}` : "إضافة منتج جديد"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg border border-[#E6D5AD] flex items-center justify-center text-[#6B1B2A] hover:bg-[#FBF1D9]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {/* Visibility Toggle */}
          <div className="flex items-center justify-between bg-[#FBF1D9]/65 border border-[#E6D5AD] rounded-xl px-4 py-2.5">
            <span className="text-xs sm:text-sm font-bold text-[#1F4D2B]">
              حالة الظهور في المتجر للعملاء
            </span>
            <button
              type="button"
              onClick={() => setActive((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                active
                  ? "bg-[#1F4D2B] text-[#FBF1D9]"
                  : "bg-[#6B1B2A] text-[#FBF1D9]"
              }`}
            >
              {active ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              <span>{active ? "ظاهر ومنشور في المتجر" : "مخفي عن المتجر"}</span>
            </button>
          </div>

          {/* Titles */}
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-[#1F4D2B] mb-1">
                اسم المنتج (بالعربي) *
              </label>
              <input
                required
                value={titleAr}
                onChange={(e) => setTitleAr(e.target.value)}
                placeholder="مثال: عسل سدر جبلي 500 جم"
                className="w-full px-3 py-2.5 rounded-xl border border-[#E6D5AD] bg-white text-sm focus:outline-none focus:border-[#1F4D2B]"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-[#1F4D2B] mb-1">
                اسم المنتج (بالإنجليزية)
              </label>
              <input
                value={titleEn}
                onChange={(e) => setTitleEn(e.target.value)}
                dir="ltr"
                placeholder="e.g. Sidr Mountain Honey 500g"
                className="w-full px-3 py-2.5 rounded-xl border border-[#E6D5AD] bg-white text-sm focus:outline-none focus:border-[#1F4D2B]"
              />
            </div>
          </div>

          {/* Subtitles */}
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-[#1F4D2B] mb-1">
                العنوان الفرعي (عربي)
              </label>
              <input
                value={subtitleAr}
                onChange={(e) => setSubtitleAr(e.target.value)}
                placeholder="عسل خام غير مسخن 100%"
                className="w-full px-3 py-2.5 rounded-xl border border-[#E6D5AD] bg-white text-sm focus:outline-none focus:border-[#1F4D2B]"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-[#1F4D2B] mb-1">
                العنوان الفرعي (إنجليزي)
              </label>
              <input
                value={subtitleEn}
                onChange={(e) => setSubtitleEn(e.target.value)}
                dir="ltr"
                placeholder="100% Pure Raw Honey"
                className="w-full px-3 py-2.5 rounded-xl border border-[#E6D5AD] bg-white text-sm focus:outline-none focus:border-[#1F4D2B]"
              />
            </div>
          </div>

          {/* Badges */}
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-[#1F4D2B] mb-1">
                الشارة (عربي)
              </label>
              <input
                value={badgeAr}
                onChange={(e) => setBadgeAr(e.target.value)}
                placeholder="الأكثر مبيعاً / طبيعي 100%"
                className="w-full px-3 py-2.5 rounded-xl border border-[#E6D5AD] bg-white text-sm focus:outline-none focus:border-[#1F4D2B]"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-[#1F4D2B] mb-1">
                الشارة (إنجليزي)
              </label>
              <input
                value={badgeEn}
                onChange={(e) => setBadgeEn(e.target.value)}
                dir="ltr"
                placeholder="Best Seller / 100% Pure"
                className="w-full px-3 py-2.5 rounded-xl border border-[#E6D5AD] bg-white text-sm focus:outline-none focus:border-[#1F4D2B]"
              />
            </div>
          </div>

          {/* Price & Stock */}
          <div className="grid grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-bold text-[#1F4D2B] mb-1">
                السعر (ج.م) *
              </label>
              <input
                type="number"
                min="1"
                required
                value={priceEgp}
                onChange={(e) => setPriceEgp(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-[#E6D5AD] bg-white text-sm font-bold text-[#6B1B2A] focus:outline-none focus:border-[#1F4D2B]"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-[#1F4D2B] mb-1">
                المخزون المتاح *
              </label>
              <input
                type="number"
                min="0"
                required
                value={stock}
                onChange={(e) => setStock(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-[#E6D5AD] bg-white text-sm focus:outline-none focus:border-[#1F4D2B]"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-[#1F4D2B] mb-1">
                السعة القصوى
              </label>
              <input
                type="number"
                min="1"
                value={maxStock}
                onChange={(e) => setMaxStock(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-[#E6D5AD] bg-white text-sm focus:outline-none focus:border-[#1F4D2B]"
              />
            </div>
          </div>

          {/* Descriptions */}
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-[#1F4D2B] mb-1">
                وصف المنتج (عربي)
              </label>
              <textarea
                rows={3}
                value={descAr}
                onChange={(e) => setDescAr(e.target.value)}
                placeholder="اكتب وصفاً تفصيلياً للمنتج وفوائده..."
                className="w-full px-3 py-2.5 rounded-xl border border-[#E6D5AD] bg-white text-sm focus:outline-none focus:border-[#1F4D2B]"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-[#1F4D2B] mb-1">
                وصف المنتج (إنجليزي)
              </label>
              <textarea
                rows={3}
                dir="ltr"
                value={descEn}
                onChange={(e) => setDescEn(e.target.value)}
                placeholder="Write product description in English..."
                className="w-full px-3 py-2.5 rounded-xl border border-[#E6D5AD] bg-white text-sm focus:outline-none focus:border-[#1F4D2B]"
              />
            </div>
          </div>

          {/* Highlights */}
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-[#1F4D2B] mb-1">
                مميزات المنتج (عربي — سطر لكل ميزة)
              </label>
              <textarea
                rows={3}
                value={highlightsArText}
                onChange={(e) => setHighlightsArText(e.target.value)}
                placeholder="عسل طبيعي 100%&#10;خام غير مسخن"
                className="w-full px-3 py-2 rounded-xl border border-[#E6D5AD] bg-white text-xs focus:outline-none focus:border-[#1F4D2B]"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-[#1F4D2B] mb-1">
                مميزات المنتج (إنجليزي — سطر لكل ميزة)
              </label>
              <textarea
                rows={3}
                dir="ltr"
                value={highlightsEnText}
                onChange={(e) => setHighlightsEnText(e.target.value)}
                placeholder="100% Pure Honey&#10;Raw & Unheated"
                className="w-full px-3 py-2 rounded-xl border border-[#E6D5AD] bg-white text-xs focus:outline-none focus:border-[#1F4D2B]"
              />
            </div>
          </div>

          {/* Categories */}
          <div>
            <label className="block text-xs font-bold text-[#1F4D2B] mb-1.5">
              تصنيف الفائدة في المتجر
            </label>
            <div className="flex flex-wrap gap-2">
              {CATEGORY_OPTIONS.map((cat) => {
                const selected = categories.includes(cat.id);
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => toggleCategory(cat.id)}
                    className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-colors ${
                      selected
                        ? "bg-[#1F4D2B] text-[#FBF1D9] border-[#1F4D2B]"
                        : "bg-white text-[#6B1B2A] border-[#E6D5AD] hover:border-[#1F4D2B]"
                    }`}
                  >
                    {cat.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Main Image */}
          <div className="space-y-2 border-t border-[#E6D5AD] pt-4">
            <label className="block text-xs font-bold text-[#1F4D2B]">
              الصورة الرئيسية للمنتج
            </label>
            <p className="text-[11px] font-medium text-[#6B1B2A]/80">
              يُفضّل رفع صورة مربعة (1:1) — وأي صورة بأبعاد مختلفة سيتم ضبطها تلقائياً داخل مربع الكارت بنفس شكل باقي المنتجات.
            </p>
            <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center">
              <img
                src={resolveAdminImageUrl(image, apiBase)}
                alt="Preview"
                className="w-20 h-20 rounded-xl object-cover border border-[#E8A317]/60 bg-[#FBF1D9] shrink-0"
              />
              <div className="flex-grow w-full space-y-2">
                <select
                  value={PRESET_IMAGES.some((p) => p.value === image) ? image : ""}
                  onChange={(e) => e.target.value && setImage(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E6D5AD] bg-white text-xs focus:outline-none focus:border-[#1F4D2B]"
                >
                  <option value="">اختر من الصور الجاهزة أو ارفع صورة خاصة...</option>
                  {PRESET_IMAGES.map((img) => (
                    <option key={img.value} value={img.value}>
                      {img.label}
                    </option>
                  ))}
                </select>
                <div className="flex gap-2">
                  <input
                    value={image}
                    onChange={(e) => setImage(e.target.value)}
                    dir="ltr"
                    placeholder="/uploads/... أو اسم صورة محلية"
                    className="flex-grow px-3 py-1.5 rounded-xl border border-[#E6D5AD] bg-white text-xs focus:outline-none focus:border-[#1F4D2B]"
                  />
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#E8A317] bg-[#FBF1D9] text-[#1F4D2B] text-xs font-bold cursor-pointer hover:bg-[#E8A317] shrink-0">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{uploading ? "جاري الرفع..." : "رفع صورة"}</span>
                    <input
                      type="file"
                      accept={IMAGE_UPLOAD_ACCEPT}
                      disabled={uploading}
                      onChange={handleMainImageUpload}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>
            </div>
          </div>

          {/* Extra Gallery Images */}
          <div className="space-y-2">
            <label className="block text-xs font-bold text-[#1F4D2B]">
              صور إضافية للمنتج (اختياري)
            </label>
            <div className="flex flex-wrap gap-2">
              {extraImages.map((img, idx) => (
                <div
                  key={`${img}-${idx}`}
                  className="relative w-16 h-16 rounded-xl overflow-hidden border border-[#E6D5AD] bg-[#FBF1D9]"
                >
                  <img
                    src={resolveAdminImageUrl(img, apiBase)}
                    alt=""
                    className="w-full h-full object-cover"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setExtraImages((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="absolute top-0.5 end-0.5 w-5 h-5 rounded-full bg-[#6B1B2A] text-white flex items-center justify-center"
                    title="حذف الصورة"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
              <label className="w-16 h-16 rounded-xl border-2 border-dashed border-[#D9C08B] hover:border-[#1F4D2B] flex flex-col items-center justify-center text-[#1F4D2B] text-[10px] font-bold cursor-pointer">
                <Plus className="w-4 h-4" />
                <span>إضافة</span>
                <input
                  type="file"
                  accept={IMAGE_UPLOAD_ACCEPT}
                  disabled={uploading}
                  onChange={handleExtraImageUpload}
                  className="hidden"
                />
              </label>
            </div>
            <div className="flex gap-2">
              <input
                value={newExtraImageUrl}
                onChange={(e) => setNewExtraImageUrl(e.target.value)}
                dir="ltr"
                placeholder="أو أضف مسار /uploads/... لصورة إضافية"
                className="flex-grow px-3 py-1.5 rounded-xl border border-[#E6D5AD] bg-white text-xs focus:outline-none focus:border-[#1F4D2B]"
              />
              <button
                type="button"
                onClick={() => {
                  const normalized = normalizeAllowedImageReference(
                    newExtraImageUrl,
                    apiBase
                  );
                  if (!normalized) {
                    setUploadError(
                      "رابط الصورة غير مسموح. ارفع الصورة أو استخدم مسار /uploads/."
                    );
                    return;
                  }
                  setUploadError("");
                  setExtraImages((prev) => [...prev, normalized]);
                  setNewExtraImageUrl("");
                }}
                className="px-3 py-1.5 rounded-xl bg-[#FBF1D9] border border-[#D9C08B] text-xs font-bold text-[#1F4D2B]"
              >
                إدراج
              </button>
            </div>
            {uploadError && (
              <p className="text-xs font-bold text-[#6B1B2A]">{uploadError}</p>
            )}
          </div>

          {saveError && (
            <div className="rounded-xl border border-[#6B1B2A]/40 bg-[#FDF0F2] px-4 py-2.5 text-xs font-bold text-[#6B1B2A]">
              {saveError}
            </div>
          )}

          <div className="flex justify-end gap-3 pt-4 border-t border-[#E6D5AD]">
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2.5 rounded-xl border border-[#E6D5AD] text-sm font-bold text-[#6B1B2A] hover:bg-[#FBF1D9]"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={saving || uploading}
              className="px-6 py-2.5 rounded-xl bg-[#B87A14] hover:bg-[#1F4D2B] text-white text-sm font-bold transition-colors shadow-sm disabled:opacity-60"
            >
              {saving
                ? "جاري الحفظ..."
                : editingProduct
                  ? "حفظ التعديلات"
                  : "إضافة المنتج للمتجر"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
